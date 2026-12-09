import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith, inDays } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

type Row = { id: string; [k: string]: unknown };
const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const notes = async (token: string) => (await db.call('notifications_list', { p_session: token })) as Row[];
const dashGroup = async (token: string, id: string) =>
  (await db.call('dashboard', { p_session: token })).groups.find((g: Row) => g.id === id);

describe('leaving after the draw', () => {
  it('flags a re-draw, and new people can join until it is re-run', async () => {
    const org = await db.signIn('rd-org@test.example', { name: 'Olga' });
    const ms = await Promise.all([1, 2, 3].map((i) => db.signIn(`rd${i}@test.example`, { name: `Member ${i}` })));
    // A past sign-up deadline must not stop someone filling the gap.
    const id = await groupWith(db, org, ms, { signup_deadline: inDays(1) });
    const token = (await view(org, id)).group.invite_token;
    await db.call('group_draw', { p_session: org, p_group: id });
    await db.sql(`update app.groups set signup_deadline = current_date - 1 where id = $1`, [id]);

    // Drawn and complete: closed to newcomers, and the link is hidden.
    const late = await db.signIn('rd-late@test.example', { name: 'Late Larry' });
    expect((await view(ms[1], id)).group.invite_token).toBeNull();
    await expect(db.call('group_join', { p_session: late, p_kind: 'link', p_token: token })).rejects.toMatchObject({ code: 'closed' });
    expect((await dashGroup(late, id)).join_blocker).toMatch(/already been drawn/);

    await db.call('group_leave', { p_session: ms[0], p_group: id });
    const v = await view(org, id);
    expect(v.group.needs_redraw).toBe(true);
    // Everyone in the group sees the link again, to share it.
    expect((await view(ms[1], id)).group.invite_token).toBe(token);
    expect((await notes(org)).find((n) => n.kind === 'redraw_needed')?.body).toMatch(/New people can join/);
    expect((await dashGroup(late, id)).join_blocker).toBeNull();

    const preview = await db.call('group_preview', { p_session: late, p_kind: 'link', p_token: token });
    expect(preview.join_blocker).toBeNull();
    expect(preview.needs_redraw).toBe(true);
    await db.call('group_join', { p_session: late, p_kind: 'link', p_token: token });
    expect((await view(late, id)).group.status).toBe('drawn');

    // Someone else asks from the company page; the organiser can let them in.
    const asker = await db.signIn('rd-ask@test.example', { name: 'Asha' });
    expect(await db.call('group_request_join', { p_session: asker, p_group: id })).toEqual({ status: 'pending', id });
    await db.call('group_decide_request', { p_session: org, p_group: id, p_user: await db.userId(asker), p_approve: true });

    const redo = await db.call('group_draw', { p_session: org, p_group: id });
    expect(redo).toMatchObject({ participants: 5, redraw: true });
    expect((await view(late, id)).assignment).toBeTruthy();
    // Closed again once re-drawn.
    const later = await db.signIn('rd-later@test.example');
    await expect(db.call('group_join', { p_session: later, p_kind: 'link', p_token: token })).rejects.toMatchObject({ code: 'closed' });
  });

  it('organisers can remove someone after the draw, which also flags a re-draw', async () => {
    const org = await db.signIn('rm-org@test.example');
    const ms = await Promise.all([1, 2, 3].map((i) => db.signIn(`rm${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('group_draw', { p_session: org, p_group: id });
    await expect(
      db.call('group_remove_member', { p_session: ms[1], p_group: id, p_user: await db.userId(ms[0]) }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await db.call('group_remove_member', { p_session: org, p_group: id, p_user: await db.userId(ms[0]) });
    expect((await view(org, id)).group.needs_redraw).toBe(true);
    expect((await notes(ms[0])).find((n) => n.kind === 'removed_from_group')?.group_id).toBeNull();
    await expect(view(ms[0], id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('nobody can leave a finished or cancelled group', async () => {
    const org = await db.signIn('lv-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`lv${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('group_cancel', { p_session: org, p_group: id });
    await expect(db.call('group_leave', { p_session: ms[0], p_group: id })).rejects.toMatchObject({ code: 'wrong_stage' });
  });
});

describe('deleting a group', () => {
  it('removes everything and tells the members', async () => {
    const org = await db.signIn('dl-org@test.example', { name: 'Dina' });
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`dl${i}@test.example`)));
    const asker = await db.signIn('dl-ask@test.example');
    const id = await groupWith(db, org, ms, { name: 'Doomed Elves' });
    await db.call('group_request_join', { p_session: asker, p_group: id });

    await expect(db.call('group_delete', { p_session: ms[0], p_group: id })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await db.call('group_delete', { p_session: org, p_group: id })).toEqual({ ok: true });

    expect(await db.sql('select count(*)::int n from app.groups where id = $1', [id])).toEqual([{ n: 0 }]);
    expect(await db.sql('select count(*)::int n from app.memberships where group_id = $1', [id])).toEqual([{ n: 0 }]);
    const n = (await notes(ms[0])).find((x) => x.kind === 'group_deleted');
    expect(n?.body).toContain('Doomed Elves');
    expect(n?.group_id).toBeNull();
    expect((await notes(asker)).some((x) => x.kind === 'join_closed')).toBe(true);
    expect((await db.call('groups_mine', { p_session: ms[0] })).some((g: Row) => g.id === id)).toBe(false);
    expect(await db.sql(`select count(*)::int n from app.audit_log where action = 'group_deleted' and group_id = $1`, [id])).toEqual([{ n: 1 }]);
  });

  it('works after the draw too', async () => {
    const org = await db.signIn('dl2-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`dl2${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('group_draw', { p_session: org, p_group: id });
    await db.call('group_delete', { p_session: org, p_group: id });
    expect(await db.sql('select count(*)::int n from app.assignments where group_id = $1', [id])).toEqual([{ n: 0 }]);
  });
});

describe('wishlist flag', () => {
  it('shows on the profile and the group view once written', async () => {
    const t = await db.signIn('wl@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`wl${i}@test.example`)));
    const id = await groupWith(db, t, ms);
    expect((await db.call('me', { p_session: t })).has_wishlist).toBe(false);
    expect((await view(t, id)).me.has_wishlist).toBe(false);
    await db.call('preferences_update', { p_session: t, p_prefs: { wishlist: '   ' } });
    expect((await db.call('me', { p_session: t })).has_wishlist).toBe(false);
    await db.call('preferences_update', { p_session: t, p_prefs: { likes: 'Tea' } });
    expect((await db.call('me', { p_session: t })).has_wishlist).toBe(true);
    expect((await view(t, id)).me.has_wishlist).toBe(true);
  });
});

describe('group_do: one action and the fresh view in one call', () => {
  it('returns the result and the group as it now looks', async () => {
    const org = await db.signIn('do-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`do${i}@test.example`)));
    const id = await groupWith(db, org, ms);

    const res = await db.call('group_do', {
      p_session: org, p_fn: 'group_set_draw_date', p_args: { p_group: id, p_draw_date: inDays(3) },
    });
    expect(res.view.group.draw_date).toBe(inDays(3));

    const drawn = await db.call('group_do', { p_session: org, p_fn: 'group_draw', p_args: { p_group: id } });
    expect(drawn.result.participants).toBe(3);
    expect(drawn.view.group.status).toBe('drawn');
    expect(drawn.view.assignment).toBeTruthy();

    const mark = await db.call('group_do', {
      p_session: ms[0], p_fn: 'gift_mark', p_args: { p_group: id, p_what: 'purchased', p_value: true },
    });
    expect(mark.view.assignment.purchased).toBe(true);
  });

  it('creates a group and returns it ready to show', async () => {
    const org = await db.signIn('do2-org@test.example');
    const res = await db.call('group_do', {
      p_session: org, p_fn: 'group_create', p_args: { p_data: { name: 'Quick Elves', exchange_date: inDays(20), budget_max: 25 } },
    });
    expect(res.result.id).toBeTruthy();
    expect(res.view.group.name).toBe('Quick Elves');
    expect(res.view.group.budget_max).toBe(25);
    expect(res.view.me.role).toBe('organiser');
  });

  it('keeps the action when the view is gone, and passes errors through', async () => {
    const org = await db.signIn('do3-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`do3${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    expect(await db.call('group_do', { p_session: ms[0], p_fn: 'group_leave', p_args: { p_group: id } })).toEqual({
      result: { ok: true }, view: null,
    });
    expect((await view(org, id)).members).toHaveLength(2);

    await expect(
      db.call('group_do', { p_session: ms[1], p_fn: 'group_draw', p_args: { p_group: id } }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // Only listed actions, and only well-formed argument names.
    for (const [fn, args] of [
      ['admin_analytics', {}],
      ['group_get', { p_group: id }],
      ['group_draw', { 'p_group => null) from app.users; --': id }],
      ['group_draw', { p_session: 'other' }],
    ] as const) {
      await expect(db.call('group_do', { p_session: org, p_fn: fn, p_args: args })).rejects.toMatchObject({ code: 'bad_request' });
    }
    // Quotes in values are just text.
    const r = await db.call('group_do', {
      p_session: org, p_fn: 'group_update', p_args: { p_group: id, p_data: { name: "O'Brien's elves'); drop table app.users; --" } },
    });
    expect(r.view.group.name).toBe("O'Brien's elves'); drop table app.users; --");
  });
});
