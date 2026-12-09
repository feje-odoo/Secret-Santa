import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith, inDays } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

type Row = { id: string; [k: string]: unknown };
const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const dash = (t: string) => db.call('dashboard', { p_session: t });
const listed = async (t: string, id: string) => (await dash(t)).groups.some((g: Row) => g.id === id);

describe('private groups', () => {
  it('stay off the Company page for everyone but their members', async () => {
    const org = await db.signIn('pv-org@test.example', { name: 'Petra' });
    const friend = await db.signIn('pv-friend@test.example', { name: 'Finn' });
    const outsider = await db.signIn('pv-out@test.example', { name: 'Oscar' });
    const id = await groupWith(db, org, [friend], { name: 'Secret Squirrels', private: true, open_to_all: true, country: 'Belgium' });

    const v = await view(org, id);
    expect(v.group.private).toBe(true);
    // "Open to everyone" makes no sense for a group nobody can see.
    expect(v.group.open_to_all).toBe(false);

    expect(await listed(org, id)).toBe(true);
    expect(await listed(friend, id)).toBe(true);
    expect((await dash(friend)).groups.find((g: Row) => g.id === id).private).toBe(true);
    expect(await listed(outsider, id)).toBe(false);
    expect((await db.call('groups_mine', { p_session: friend })).find((g: Row) => g.id === id).private).toBe(true);

    // Nobody outside can ask to join it, or join it by its id.
    await expect(db.call('group_request_join', { p_session: outsider, p_group: id }))
      .rejects.toMatchObject({ code: 'not_found' });
    await expect(db.call('group_preview', { p_session: outsider, p_kind: 'open', p_token: id }))
      .rejects.toMatchObject({ code: 'invalid_invite' });
    await expect(db.call('group_join', { p_session: outsider, p_kind: 'open', p_token: id }))
      .rejects.toMatchObject({ code: 'invalid_invite' });
    // And they cannot read it.
    await expect(view(outsider, id)).rejects.toBeTruthy();

    // The invite link still works.
    const token = v.group.invite_token;
    expect((await db.call('group_preview', { p_session: outsider, p_kind: 'link', p_token: token })).name).toBe('Secret Squirrels');
    await db.call('group_join', { p_session: outsider, p_kind: 'link', p_token: token });
    expect(await listed(outsider, id)).toBe(true);

    // Anonymous company totals still count it; no names are given out.
    const stranger = await db.signIn('pv-stranger@test.example');
    const d = await dash(stranger);
    expect(d.groups.some((g: Row) => g.id === id)).toBe(false);
    expect(JSON.stringify(d)).not.toContain('Secret Squirrels');
    expect(d.headline.groups).toBeGreaterThanOrEqual(1);
  });

  it('can be made private or public again later, and group_do passes the flag', async () => {
    const org = await db.signIn('pv2-org@test.example');
    const other = await db.signIn('pv2-other@test.example');
    const { result } = await db.call('group_do', {
      p_session: org,
      p_fn: 'group_create',
      p_args: { p_data: { name: 'Quiet Elves', exchange_date: inDays(10), private: true } },
    });
    const id = result.id;
    expect(await listed(other, id)).toBe(false);

    await db.call('group_update', { p_session: org, p_group: id, p_data: { private: false, open_to_all: true } });
    expect((await view(org, id)).group).toMatchObject({ private: false, open_to_all: true });
    expect(await listed(other, id)).toBe(true);
    expect(await db.call('group_request_join', { p_session: other, p_group: id })).toEqual({ status: 'member', id });

    // Going private again switches off open joining.
    await db.call('group_update', { p_session: org, p_group: id, p_data: { private: true } });
    expect((await view(org, id)).group).toMatchObject({ private: true, open_to_all: false });
    // Members keep seeing it.
    expect(await listed(other, id)).toBe(true);

    // Editing other fields leaves it private.
    await db.call('group_update', { p_session: org, p_group: id, p_data: { name: 'Quieter Elves' } });
    expect((await view(org, id)).group.private).toBe(true);

    const admin = await db.call('admin_groups', { p_session: await db.signIn('pv-admin@test.example', { admin: true }) });
    expect(admin.find((g: Row) => g.id === id).private).toBe(true);
  });

  it('new groups are public unless asked', async () => {
    const org = await db.signIn('pv3-org@test.example');
    const id = await groupWith(db, org, []);
    expect((await view(org, id)).group.private).toBe(false);
  });
});
