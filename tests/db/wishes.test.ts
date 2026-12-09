import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const wish = (t: string, g: string, users: string[] | null) =>
  db.call('santa_wishes_set', { p_session: t, p_group: g, p_users: users === null ? null : JSON.stringify(users) });

/** How often `giver` ends up gifting `receiver` over many draws of these members. */
async function rate(members: string[], giver: string, receiver: string, prefs: [string, string][] = [], ex: [string, string][] = [], runs = 1200) {
  const rows = (await db.sql(
    `select count(*) filter (where r.giver_id = $2 and r.receiver_id = $3)::int as hits,
            count(distinct s)::int as draws,
            count(*) filter (where r.method <> 'loop')::int as not_loop
       from generate_series(1, $4::int) s,
            lateral app.match(case when s > 0 then $1::uuid[] end, $5::uuid[], $6::uuid[], $7::uuid[], $8::uuid[]) r`,
    [members, giver, receiver, runs, ex.map((e) => e[0]), ex.map((e) => e[1]), prefs.map((p) => p[0]), prefs.map((p) => p[1])],
  )) as { hits: number; draws: number; not_loop: number }[];
  return { share: rows[0].hits / rows[0].draws, notLoop: rows[0].not_loop };
}

async function ids(n: number) {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(await db.userId(await db.signIn(`wm${Date.now()}-${i}-${Math.random()}@test.example`)));
  return out;
}

describe('the draw with Santa wishes', () => {
  it('nudges, but does not force: a wish roughly 1.5x as likely in a group of 4', async () => {
    const m = await ids(4);
    // Baseline: in a single loop of 4, any given giver -> receiver happens 1/3 of the time.
    const base = await rate(m, m[1], m[0]);
    expect(base.share).toBeGreaterThan(0.27);
    expect(base.share).toBeLessThan(0.4);
    // m[0] would like m[1] as their Santa. With weight 2 that becomes 1/2.
    const wished = await rate(m, m[1], m[0], [[m[1], m[0]]]);
    expect(wished.share).toBeGreaterThan(0.43);
    expect(wished.share).toBeLessThan(0.58);
    expect(wished.notLoop).toBe(0);
  });

  it('never breaks an exclusion to grant a wish', async () => {
    const m = await ids(5);
    const r = await rate(m, m[1], m[0], [[m[1], m[0]]], [[m[1], m[0]]], 200);
    expect(r.share).toBe(0);
  });

  it('a mutual wish never makes a two-person swap', async () => {
    const m = await ids(5);
    const rows = (await db.sql(
      `select s, r.giver_id, r.receiver_id from generate_series(1, 400) s,
              lateral app.match(case when s > 0 then $1::uuid[] end, '{}', '{}', $2::uuid[], $3::uuid[]) r`,
      [m, [m[0], m[1]], [m[1], m[0]]],
    )) as { s: number; giver_id: string; receiver_id: string }[];
    const byDraw = new Map<number, Map<string, string>>();
    for (const r of rows) {
      if (!byDraw.has(r.s)) byDraw.set(r.s, new Map());
      byDraw.get(r.s)!.set(r.giver_id, r.receiver_id);
    }
    let either = 0;
    for (const pairs of byDraw.values()) {
      expect(pairs.get(m[0]) === m[1] && pairs.get(m[1]) === m[0]).toBe(false);
      if (pairs.get(m[0]) === m[1] || pairs.get(m[1]) === m[0]) either++;
    }
    // Without wishes it's 2/4 = 50% for one of the two directions; with both wished it's higher.
    expect(either / byDraw.size).toBeGreaterThan(0.56);
  });
});

describe('choosing wishes', () => {
  it('lets participants name up to a third of the group, privately, before the draw', async () => {
    const tokens = await Promise.all(Array.from({ length: 7 }, (_, i) => db.signIn(`wc${i}@test.example`, { name: `Wc ${i}` })));
    const [org, ...rest] = tokens;
    const gid = await groupWith(db, org, rest);
    const uid = await Promise.all(tokens.map((t) => db.userId(t)));

    const v = await view(tokens[1], gid);
    expect(v.santa_wishes).toEqual({ max: 2, mine: [] });
    await expect(wish(tokens[1], gid, [uid[2], uid[3], uid[4]])).rejects.toMatchObject({ code: 'bad_request' });
    await expect(wish(tokens[1], gid, [uid[1]])).rejects.toMatchObject({ code: 'bad_request' });
    await expect(wish(tokens[1], gid, ['not-a-uuid'])).rejects.toMatchObject({ code: 'bad_request' });
    const stranger = await db.userId(await db.signIn('wc-x@test.example'));
    await expect(wish(tokens[1], gid, [stranger])).rejects.toMatchObject({ code: 'bad_request' });

    await wish(tokens[1], gid, [uid[2], uid[3]]);
    expect((await view(tokens[1], gid)).santa_wishes.mine.sort()).toEqual([uid[2], uid[3]].sort());
    // Nobody else, organiser included, can see them.
    for (const t of [org, tokens[2], tokens[3]]) {
      const other = await view(t, gid);
      expect(other.santa_wishes.mine).toEqual([]);
      expect(JSON.stringify(other)).not.toContain('santa_id');
    }
    // Through the one-trip dispatcher, and clearing.
    const { view: after } = await db.call('group_do', {
      p_session: tokens[1], p_fn: 'santa_wishes_set', p_args: { p_group: gid, p_users: [uid[4]] },
    });
    expect(after.santa_wishes.mine).toEqual([uid[4]]);
    await wish(tokens[2], gid, [uid[1]]);

    // Locked after the draw and hidden; still used by a re-draw; gone at the close.
    await db.call('group_draw', { p_session: org, p_group: gid });
    expect((await view(tokens[1], gid)).santa_wishes).toBeUndefined();
    await expect(wish(tokens[1], gid, [])).rejects.toMatchObject({ code: 'wrong_stage' });
    expect((await db.call('my_data_export', { p_session: tokens[1] })).santa_wishes).toHaveLength(1);
    await db.call('group_cancel', { p_session: org, p_group: gid });
    const left = (await db.sql('select count(*)::int as n from app.santa_wishes where group_id = $1', [gid])) as { n: number }[];
    expect(left[0].n).toBe(0);
  });

  it('people sitting out cannot wish, and the limit is at least one', async () => {
    const tokens = await Promise.all([0, 1, 2].map((i) => db.signIn(`wl${i}@test.example`)));
    const gid = await groupWith(db, tokens[0], tokens.slice(1), { organiser_participating: false });
    await expect(wish(tokens[0], gid, [])).rejects.toMatchObject({ code: 'bad_request' });
    expect((await view(tokens[1], gid)).santa_wishes.max).toBe(1);
  });
});
