// Permission tests: prove that nobody can read data they should not see.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith } from './harness';

let db: TestDb;
let org: string, a: string, b: string, c: string, outsider: string;
let gid: string;

beforeAll(async () => {
  db = await TestDb.create();
  org = await db.signIn('organiser@test.example', { name: 'Olive Organiser', department: 'Sales' });
  a = await db.signIn('ann@test.example', { name: 'Ann' });
  b = await db.signIn('bob@test.example', { name: 'Bob' });
  c = await db.signIn('cat@test.example', { name: 'Cat' });
  outsider = await db.signIn('viewer@test.example', { name: 'Vera Viewer', department: 'Marketing' });
  await db.call('preferences_update', { p_session: a, p_prefs: { wishlist: 'ANN-SECRET-WISHLIST' } });
  gid = await groupWith(db, org, [a, b, c]);
  await db.call('group_draw', { p_session: org, p_group: gid });
});
afterAll(async () => db?.close());

function asAnon(sql: string) {
  return db.sql(`set role anon; ${sql}`).finally(() => db.sql('reset role'));
}

describe('direct database access', () => {
  it.each(['users', 'assignments', 'preferences', 'sessions', 'events', 'auth_codes'])(
    'anon cannot read app.%s',
    async (table) => {
      await expect(asAnon(`select * from app.${table}`)).rejects.toThrow(/permission denied/);
    },
  );

  it('anon cannot call internal helpers', async () => {
    await expect(asAnon(`select * from app.match(array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()])`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it.each(['auth_store_code', 'auth_verify_code', 'auth_google_sign_in', 'auth_rate_hit', 'admin_account', 'invites_create'])(
    'anon cannot call service-only function %s',
    async (fn) => {
      const rows = await db.sql(
        `select has_function_privilege('anon', p.oid, 'execute') as ok
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].ok).toBe(false);
    },
  );

  it('every app table has row-level security enabled', async () => {
    const rows = await db.sql(
      `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'app' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it('every public function pins its search_path', async () => {
    const rows = await db.sql(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'app') and p.prokind = 'f'
          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`,
    );
    expect(rows).toEqual([]);
  });

  it('no raw email address is stored anywhere', async () => {
    const dump = JSON.stringify(await db.sql('select * from app.users')) +
      JSON.stringify(await db.sql('select * from app.auth_codes')) +
      JSON.stringify(await db.sql('select * from app.events'));
    expect(dump).not.toMatch(/@test\.example/);
  });
});

describe('sessions', () => {
  it('rejects missing or forged session tokens', async () => {
    await expect(db.call('me', { p_session: null })).rejects.toMatchObject({ code: 'unauthorised' });
    await expect(db.call('me', { p_session: 'x'.repeat(43) })).rejects.toMatchObject({ code: 'unauthorised' });
  });
});

describe('pairing privacy', () => {
  it('a participant sees only who they gift, never who gifts them', async () => {
    const view = await db.call('group_get', { p_session: a, p_group: gid });
    expect(view.assignment.receiver.display_name).toBeTruthy();
    expect(view.my_gift).toEqual({ received: false, note: null, thanks: null });
    expect(view.reveal).toBeUndefined();

    // Ann's gifter is the only person who sees Ann's wishlist.
    const views = await Promise.all([org, a, b, c].map((t) => db.call('group_get', { p_session: t, p_group: gid })));
    const seeing = views.filter((v) => JSON.stringify(v).includes('ANN-SECRET-WISHLIST'));
    expect(seeing).toHaveLength(1);
    expect(seeing[0].assignment.receiver.display_name).toBe('Ann');
    // And nothing in Ann's own view identifies her gifter.
    const gifter = (await db.sql(
      `select u.display_name from app.assignments x join app.users u on u.id = x.giver_id
        join app.users r on r.id = x.receiver_id where x.group_id = $1 and r.display_name = 'Ann'`,
      [gid],
    ))[0].display_name;
    // In a single loop of four, Ann's gifter is not the person Ann gifts.
    const annView = views[1];
    expect(annView.assignment.receiver.display_name).not.toBe(gifter);
    expect(JSON.stringify({ a: annView.assignment, g: annView.my_gift })).not.toContain(gifter);
  });

  it('the organiser sees no pairings beyond their own', async () => {
    const view = await db.call('group_get', { p_session: org, p_group: gid });
    const own = await db.sql(
      `select r.display_name from app.assignments x join app.users r on r.id = x.receiver_id
         join app.users g on g.id = x.giver_id where x.group_id = $1 and g.display_name = 'Olive Organiser'`,
      [gid],
    );
    expect(view.assignment.receiver.display_name).toBe(own[0].display_name);
    expect(view.reveal).toBeUndefined();
    // The organiser block holds settings and counts, never pairings.
    expect(Object.keys(view.organiser).sort()).toEqual(['exclusions', 'invites_accepted', 'invites_pending', 'requests']);
    expect(view.organiser.exclusions).toEqual([]);
    expect(view.organiser.requests).toEqual([]);
  });

  it('non-members cannot open the group', async () => {
    await expect(db.call('group_get', { p_session: outsider, p_group: gid })).rejects.toMatchObject({ code: 'not_found' });
    await expect(db.call('gift_mark', { p_session: outsider, p_group: gid, p_what: 'given', p_value: true })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('the company dashboard shows counts only, with no names or pairings', async () => {
    const dash = await db.call('dashboard', { p_session: outsider });
    const text = JSON.stringify(dash);
    for (const name of ['Ann', 'Bob', 'Cat', 'Olive', 'ANN-SECRET-WISHLIST']) expect(text).not.toContain(name);
    expect(text).not.toMatch(/invite_token|giver|receiver/);
    const g = dash.groups.find((x: { id: string }) => x.id === gid);
    expect(g).toMatchObject({ participants: 4, given: 0, is_member: false });
  });

  it('analytics events never contain user ids, names or pairings', async () => {
    const events = JSON.stringify(await db.sql('select * from app.events'));
    const users = await db.sql('select id::text, display_name, email_hash from app.users');
    for (const u of users) {
      expect(events).not.toContain(u.id);
      expect(events).not.toContain(u.email_hash);
      if (u.display_name) expect(events).not.toContain(u.display_name);
    }
  });

  it('admin functions require an admin', async () => {
    await expect(db.call('admin_analytics', { p_session: a })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(db.call('admin_groups', { p_session: a })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('the full reveal appears to members only after completion', async () => {
    const before = await db.call('group_get', { p_session: b, p_group: gid });
    expect(before.reveal).toBeUndefined();
    for (const t of [org, a, b, c]) {
      await db.call('gift_mark', { p_session: t, p_group: gid, p_what: 'given', p_value: true });
    }
    let last;
    for (const t of [org, a, b, c]) {
      last = await db.call('gift_mark', { p_session: t, p_group: gid, p_what: 'received', p_value: true });
    }
    expect(last.completed).toBe(true);
    const after = await db.call('group_get', { p_session: b, p_group: gid });
    expect(after.group.status).toBe('completed');
    expect(after.reveal).toHaveLength(4);
    // Viewers still only see counts.
    const dash = await db.call('dashboard', { p_session: outsider });
    expect(JSON.stringify(dash)).not.toContain('Ann');
    expect(dash.groups.find((x: { id: string }) => x.id === gid)).toMatchObject({ status: 'completed', received: 4 });
  });
});

describe('when matches are revealed', () => {
  const unwrap = (t: string, g: string) => db.call('gift_mark', { p_session: t, p_group: g, p_what: 'revealed', p_value: true });
  const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });

  it("in 'after_unwrap' groups, each participant sees everyone's matches once they unwrap their own", async () => {
    const o = await db.signIn('rv-org@test.example', { name: 'Rhea' });
    const ms = await Promise.all([1, 2, 3].map((i) => db.signIn(`rv${i}@test.example`, { name: `Rv ${i}` })));
    // New groups keep matches secret until the end unless asked otherwise.
    expect((await view(o, await groupWith(db, o, []))).group.reveal_mode).toBe('at_close');
    const g = await groupWith(db, o, ms, { reveal_mode: 'after_unwrap' });
    await db.call('group_draw', { p_session: o, p_group: g });

    expect((await view(ms[0], g)).reveal).toBeUndefined();
    await unwrap(ms[0], g);
    const opened = await view(ms[0], g);
    expect(opened.reveal).toHaveLength(4);
    expect(opened.my_feedback).toBeUndefined();
    // Someone who hasn't unwrapped yet still sees nothing.
    expect((await view(ms[1], g)).reveal).toBeUndefined();
    // The organiser follows the same rule as everyone else.
    expect((await view(o, g)).reveal).toBeUndefined();

    // While a re-draw is pending the chain is broken, so it is hidden again.
    await db.call('my_data_delete', { p_session: ms[2], p_confirm: 'DELETE' });
    expect((await view(ms[0], g)).reveal).toBeUndefined();
  });

  it('an organiser who sits out waits for the close', async () => {
    const o = await db.signIn('rv-out@test.example', { name: 'Sid' });
    const ms = await Promise.all([1, 2, 3].map((i) => db.signIn(`rvo${i}@test.example`)));
    const g = await groupWith(db, o, ms, { organiser_participating: false, reveal_mode: 'after_unwrap' });
    await db.call('group_draw', { p_session: o, p_group: g });
    for (const t of ms) await unwrap(t, g);
    expect((await view(ms[0], g)).reveal).toHaveLength(3);
    expect((await view(o, g)).reveal).toBeUndefined();
  });

  it("'at_close' keeps matches secret until the exchange is closed", async () => {
    const o = await db.signIn('rc-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rc${i}@test.example`)));
    const g = await groupWith(db, o, ms, { reveal_mode: 'at_close' });
    await db.call('group_draw', { p_session: o, p_group: g });
    for (const t of [o, ...ms]) await unwrap(t, g);
    expect((await view(ms[0], g)).reveal).toBeUndefined();
    await db.sql('update app.groups set exchange_date = current_date where id = $1', [g]);
    await db.call('group_complete', { p_session: o, p_group: g });
    expect((await view(ms[0], g)).reveal).toHaveLength(3);
  });

  it('the setting is shown before joining, validated, and fixed once drawn', async () => {
    const o = await db.signIn('rs-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rs${i}@test.example`)));
    const g = await groupWith(db, o, ms, { reveal_mode: 'at_close' });
    const token = (await view(o, g)).group.invite_token;
    const preview = await db.call('group_preview', { p_session: outsider, p_kind: 'link', p_token: token });
    expect(preview.reveal_mode).toBe('at_close');
    await expect(db.call('group_update', { p_session: o, p_group: g, p_data: { reveal_mode: 'everyone' } })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await db.call('group_update', { p_session: o, p_group: g, p_data: { reveal_mode: 'after_unwrap' } });
    expect((await view(o, g)).group.reveal_mode).toBe('after_unwrap');
    await db.call('group_draw', { p_session: o, p_group: g });
    await expect(db.call('group_update', { p_session: o, p_group: g, p_data: { reveal_mode: 'at_close' } })).rejects.toMatchObject({
      code: 'wrong_stage',
    });
  });
});
