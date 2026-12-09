import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, TestDb, groupWith } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

type Pair = { giver_id: string; receiver_id: string; method: string };

async function ids(n: number): Promise<string[]> {
  const rows = await db.sql('select gen_random_uuid()::text as id from generate_series(1, $1)', [n]);
  return rows.map((r) => r.id);
}

async function match(members: string[], ex: [string, string][] = []): Promise<Pair[]> {
  try {
    return await db.sql('select giver_id::text, receiver_id::text, method from app.match($1::uuid[], $2::uuid[], $3::uuid[])', [
      members,
      ex.map((e) => e[0]),
      ex.map((e) => e[1]),
    ]);
  } catch (e) {
    const err = e as { message: string; detail?: string };
    throw new ApiError(err.message, err.detail ?? '');
  }
}

/** Checks the result is a valid derangement and returns its cycle count. */
function validate(members: string[], pairs: Pair[], ex: [string, string][] = []): number {
  expect(pairs).toHaveLength(members.length);
  const givers = new Set(pairs.map((p) => p.giver_id));
  const receivers = new Set(pairs.map((p) => p.receiver_id));
  expect(givers).toEqual(new Set(members)); // everyone gives exactly once
  expect(receivers).toEqual(new Set(members)); // everyone receives exactly once
  for (const p of pairs) {
    expect(p.giver_id).not.toBe(p.receiver_id); // nobody draws themselves
    expect(ex.some(([g, r]) => g === p.giver_id && r === p.receiver_id)).toBe(false);
  }
  // count cycles
  const next = new Map(pairs.map((p) => [p.giver_id, p.receiver_id]));
  const seen = new Set<string>();
  let cycles = 0;
  for (const m of members) {
    if (seen.has(m)) continue;
    cycles++;
    let cur = m;
    while (!seen.has(cur)) {
      seen.add(cur);
      cur = next.get(cur)!;
    }
  }
  return cycles;
}

describe('matching engine (app.match)', () => {
  it('rejects groups smaller than three', async () => {
    await expect(match(await ids(2))).rejects.toMatchObject({ code: 'too_small' });
    await expect(match([])).rejects.toMatchObject({ code: 'too_small' });
  });

  it.each([3, 4, 5, 7, 12, 50, 250])('produces a single closed loop for %i people', async (n) => {
    const members = await ids(n);
    const pairs = await match(members);
    expect(validate(members, pairs)).toBe(1);
    expect(pairs[0].method).toBe('loop');
  });

  it('respects exclusions in both directions (couples)', async () => {
    for (let run = 0; run < 25; run++) {
      const m = await ids(4);
      const ex: [string, string][] = [
        [m[0], m[1]], [m[1], m[0]],
        [m[2], m[3]], [m[3], m[2]],
      ];
      const pairs = await match(m, ex);
      expect(validate(m, pairs, ex)).toBe(1);
    }
  });

  it('finds a loop by search when random loops almost always fail', async () => {
    // 12 people who may only gift the next or next-but-one person.
    const m = await ids(12);
    const ex: [string, string][] = [];
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++)
        if (i !== j && j !== (i + 1) % 12 && j !== (i + 2) % 12) ex.push([m[i], m[j]]);
    const pairs = await match(m, ex);
    expect(validate(m, pairs, ex)).toBe(1);
  });

  it('falls back to several smaller loops when no single loop exists', async () => {
    // Two teams of three that may only gift within their own team.
    const m = await ids(6);
    const ex: [string, string][] = [];
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 6; j++)
        if (Math.floor(i / 3) !== Math.floor(j / 3)) ex.push([m[i], m[j]]);
    const pairs = await match(m, ex);
    expect(validate(m, pairs, ex)).toBe(2);
    expect(pairs[0].method).toBe('derangement');
  });

  it('reports an impossible draw instead of breaking a rule', async () => {
    const m = await ids(3);
    await expect(match(m, [[m[0], m[1]], [m[0], m[2]]])).rejects.toMatchObject({ code: 'draw_impossible' });
  });

  it('is unbiased: every valid loop of 4 appears about equally often', async () => {
    // With 4 people there are 6 directed single loops. Over 1,200 draws each
    // should appear ~200 times; we allow a wide margin to keep this stable.
    const m = await ids(4);
    const rows = await db.sql(
      `select key, count(*)::int as n from (
         select string_agg(r.receiver_id::text, ',' order by array_position($1::uuid[], r.giver_id)) as key
           from generate_series(1, 1200) s,
                lateral app.match(case when s > 0 then $1::uuid[] end) r group by s) t
        group by key`,
      [m],
    );
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.n).toBeGreaterThan(120);
  });

  it('uses unbiased crypto randomness for rand_below', async () => {
    const rows = await db.sql(
      'select v, count(*)::int n from (select app.rand_below(3) v from generate_series(1, 3000)) t group by v order by v',
    );
    expect(rows.map((r) => r.v)).toEqual([0, 1, 2]);
    for (const r of rows) expect(r.n).toBeGreaterThan(850);
  });
});

describe('group draw', () => {
  it('only organisers can draw, and it is atomic', async () => {
    const org = await db.signIn('org@test.example');
    const a = await db.signIn('a@test.example');
    const b = await db.signIn('b@test.example');
    const gid = await groupWith(db, org, [a, b]);

    await expect(db.call('group_draw', { p_session: a, p_group: gid })).rejects.toMatchObject({ code: 'forbidden' });

    // Make the draw impossible: org may not gift either a or b.
    const [ua, ub, uo] = await Promise.all([db.userId(a), db.userId(b), db.userId(org)]);
    await db.call('exclusion_set', { p_session: org, p_group: gid, p_giver: uo, p_receiver: ua, p_both_ways: false, p_excluded: true });
    await db.call('exclusion_set', { p_session: org, p_group: gid, p_giver: uo, p_receiver: ub, p_both_ways: false, p_excluded: true });
    await expect(db.call('group_draw', { p_session: org, p_group: gid })).rejects.toMatchObject({ code: 'draw_impossible' });
    // Nothing was written and the group is still open.
    expect(await db.sql('select count(*)::int n from app.assignments where group_id = $1', [gid])).toEqual([{ n: 0 }]);
    expect((await db.call('group_get', { p_session: org, p_group: gid })).group.status).toBe('open');

    await db.call('exclusion_set', { p_session: org, p_group: gid, p_giver: uo, p_receiver: ub, p_both_ways: false, p_excluded: false });
    const res = await db.call('group_draw', { p_session: org, p_group: gid });
    expect(res.participants).toBe(3);
    const pairs = await db.sql('select giver_id::text, receiver_id::text from app.assignments where group_id = $1', [gid]);
    expect(pairs.find((p) => p.giver_id === uo)!.receiver_id).toBe(ub);

    // Cannot draw twice (leaving after the draw is covered in redraw.test.ts).
    await expect(db.call('group_draw', { p_session: org, p_group: gid })).rejects.toMatchObject({ code: 'wrong_stage' });
  });

  it('leaves out an organiser who is not participating', async () => {
    const org = await db.signIn('hr@test.example');
    const ms = await Promise.all(['x', 'y', 'z'].map((n) => db.signIn(`${n}@test.example`)));
    const gid = await groupWith(db, org, ms, { organiser_participating: false });
    await db.call('group_draw', { p_session: org, p_group: gid });
    const view = await db.call('group_get', { p_session: org, p_group: gid });
    expect(view.assignment).toBeUndefined();
    expect(view.progress.participants).toBe(3);
  });

  it('runs automatically on the draw date via the scheduler', async () => {
    const org = await db.signIn('sched@test.example');
    const ms = await Promise.all(['s1', 's2'].map((n) => db.signIn(`${n}@test.example`)));
    const gid = await groupWith(db, org, ms, { draw_date: new Date().toISOString().slice(0, 10) });
    const out = await db.sql('select app.run_scheduled() as r');
    expect(out[0].r.drawn).toBeGreaterThanOrEqual(1);
    expect((await db.call('group_get', { p_session: org, p_group: gid })).group.status).toBe('drawn');
  });
});
