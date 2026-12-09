import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith, inDays } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

type Row = { id: string; [k: string]: unknown };
const dashGroup = async (token: string, id: string) =>
  (await db.call('dashboard', { p_session: token })).groups.find((g: Row) => g.id === id);
const notes = async (token: string) => (await db.call('notifications_list', { p_session: token })) as Row[];

describe('asking to join from the company page', () => {
  it('organiser approves a request and the person is in', async () => {
    const org = await db.signIn('rq-org@test.example', { name: 'Rita Organiser' });
    const asker = await db.signIn('rq-ask@test.example', { name: 'Arun Asker' });
    const id = await groupWith(db, org, []);

    expect(await db.call('group_request_join', { p_session: asker, p_group: id })).toEqual({ status: 'pending', id });
    // Asking twice is harmless.
    expect(await db.call('group_request_join', { p_session: asker, p_group: id })).toEqual({ status: 'pending', id });
    expect((await dashGroup(asker, id)).my_request).toBe('pending');
    // Not a member yet: the group page stays closed.
    await expect(db.call('group_get', { p_session: asker, p_group: id })).rejects.toMatchObject({ code: 'not_found' });

    const orgView = await db.call('group_get', { p_session: org, p_group: id });
    expect(orgView.organiser.requests).toHaveLength(1);
    expect(orgView.organiser.requests[0].display_name).toBe('Arun Asker');
    const mine = await db.call('groups_mine', { p_session: org });
    expect(mine.find((g: Row) => g.id === id).pending_requests).toBe(1);
    expect((await notes(org)).some((n) => n.kind === 'join_requested')).toBe(true);

    await db.call('group_decide_request', {
      p_session: org, p_group: id, p_user: orgView.organiser.requests[0].id, p_approve: true,
    });
    const view = await db.call('group_get', { p_session: asker, p_group: id });
    expect(view.members.map((m: Row) => m.display_name)).toContain('Arun Asker');
    expect((await dashGroup(asker, id)).is_member).toBe(true);
    expect((await dashGroup(asker, id)).my_request).toBeNull();
    expect((await notes(asker)).find((n) => n.kind === 'join_approved')?.group_id).toBe(id);
    expect((await db.call('group_get', { p_session: org, p_group: id })).organiser.requests).toEqual([]);
  });

  it('a declined request cannot be resent, and only organisers decide', async () => {
    const org = await db.signIn('rq2-org@test.example');
    const member = await db.signIn('rq2-mem@test.example');
    const asker = await db.signIn('rq2-ask@test.example');
    const id = await groupWith(db, org, [member]);
    await db.call('group_request_join', { p_session: asker, p_group: id });
    const askerId = await db.userId(asker);

    await expect(
      db.call('group_decide_request', { p_session: member, p_group: id, p_user: askerId, p_approve: true }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    await db.call('group_decide_request', { p_session: org, p_group: id, p_user: askerId, p_approve: false });
    expect((await dashGroup(asker, id)).my_request).toBe('declined');
    const declined = (await notes(asker)).find((n) => n.kind === 'join_declined');
    expect(declined?.group_id).toBeNull();
    await expect(db.call('group_request_join', { p_session: asker, p_group: id })).rejects.toMatchObject({ code: 'declined' });
    await expect(
      db.call('group_decide_request', { p_session: org, p_group: id, p_user: askerId, p_approve: true }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('a request can be withdrawn', async () => {
    const org = await db.signIn('rq3-org@test.example');
    const asker = await db.signIn('rq3-ask@test.example');
    const id = await groupWith(db, org, []);
    await db.call('group_request_join', { p_session: asker, p_group: id });
    await db.call('group_cancel_request', { p_session: asker, p_group: id });
    expect((await dashGroup(asker, id)).my_request).toBeNull();
    expect((await db.call('group_get', { p_session: org, p_group: id })).organiser.requests).toEqual([]);
  });

  it('groups open to everyone let people straight in', async () => {
    const org = await db.signIn('rq4-org@test.example');
    const asker = await db.signIn('rq4-ask@test.example');
    const id = await groupWith(db, org, [], { open_to_all: true });
    expect(await db.call('group_request_join', { p_session: asker, p_group: id })).toEqual({ status: 'member', id });
    expect(await db.call('group_request_join', { p_session: asker, p_group: id })).toEqual({ status: 'member', id });
  });

  it('full, drawn and past-deadline groups say why they are closed', async () => {
    const org = await db.signIn('rq5-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rq5-${i}@test.example`)));
    const asker = await db.signIn('rq5-ask@test.example');

    const full = await groupWith(db, org, ms, { max_participants: 3 });
    expect((await dashGroup(asker, full)).join_blocker).toMatch(/full/);
    await expect(db.call('group_request_join', { p_session: asker, p_group: full })).rejects.toMatchObject({ code: 'closed' });

    const late = await groupWith(db, org, ms);
    await db.sql(`update app.groups set signup_deadline = current_date - 1 where id = $1`, [late]);
    expect((await dashGroup(asker, late)).join_blocker).toMatch(/Sign-ups .* closed/);

    const drawn = await groupWith(db, org, ms);
    await db.call('group_draw', { p_session: org, p_group: drawn });
    expect((await dashGroup(asker, drawn)).join_blocker).toMatch(/already been drawn/);
    await expect(db.call('group_request_join', { p_session: asker, p_group: drawn })).rejects.toMatchObject({ code: 'closed' });
  });

  it('approving respects the size limit', async () => {
    const org = await db.signIn('rq6-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rq6-${i}@test.example`)));
    const id = await groupWith(db, org, [ms[0]], { max_participants: 3 });
    const late = await db.signIn('rq6-late@test.example');
    await db.call('group_request_join', { p_session: late, p_group: id });
    const token = (await db.call('group_get', { p_session: org, p_group: id })).group.invite_token;
    await db.call('group_join', { p_session: ms[1], p_kind: 'link', p_token: token });
    await expect(
      db.call('group_decide_request', { p_session: org, p_group: id, p_user: await db.userId(late), p_approve: true }),
    ).rejects.toMatchObject({ code: 'full' });
  });

  it('drawing names closes open requests and tells the people waiting', async () => {
    const org = await db.signIn('rq7-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rq7-${i}@test.example`)));
    const asker = await db.signIn('rq7-ask@test.example');
    const id = await groupWith(db, org, ms);
    await db.call('group_request_join', { p_session: asker, p_group: id });
    await db.call('group_draw', { p_session: org, p_group: id });
    expect((await dashGroup(asker, id)).my_request).toBeNull();
    expect((await notes(asker)).some((n) => n.kind === 'join_closed')).toBe(true);
    // The draw only paired members.
    expect((await db.call('group_get', { p_session: org, p_group: id })).progress.participants).toBe(3);
  });

  it('hidden groups cannot be asked to join', async () => {
    const org = await db.signIn('rq8-org@test.example');
    const asker = await db.signIn('rq8-ask@test.example');
    const id = await groupWith(db, org, []);
    await db.sql(`update app.groups set hidden = true where id = $1`, [id]);
    await expect(db.call('group_request_join', { p_session: asker, p_group: id })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('countries and avatars', () => {
  it('profiles keep country and avatar style; groups default to the organiser’s country', async () => {
    const be = await db.signIn('be@test.example');
    await db.call('profile_update', {
      p_session: be, p_display_name: 'Bea', p_department: null, p_avatar_emoji: '🦌',
      p_country: '  Belgium ', p_avatar_bg: 'snow', p_avatar_sticker: '🎅',
    });
    const me = await db.call('me', { p_session: be });
    expect(me).toMatchObject({ country: 'Belgium', avatar_emoji: '🦌', avatar_bg: 'snow', avatar_sticker: '🎅' });

    // Leaving a field out keeps it; an empty string clears it.
    await db.call('profile_update', { p_session: be, p_display_name: 'Bea', p_department: null, p_avatar_emoji: '🦌' });
    expect((await db.call('me', { p_session: be })).country).toBe('Belgium');
    await db.call('profile_update', {
      p_session: be, p_display_name: 'Bea', p_department: null, p_avatar_emoji: '🦌', p_avatar_sticker: '',
    });
    expect((await db.call('me', { p_session: be })).avatar_sticker).toBeNull();

    // A background the app does not know is dropped rather than stored.
    const odd = await db.call('profile_update', {
      p_session: be, p_display_name: 'Bea', p_department: null, p_avatar_emoji: '🦌', p_avatar_bg: 'Not a colour!',
    });
    expect(odd.avatar_bg).toBeNull();

    const { id } = await db.call('group_create', { p_session: be, p_data: { name: 'Brussels elves', exchange_date: inDays(10) } });
    expect((await db.call('group_get', { p_session: be, p_group: id })).group.country).toBe('Belgium');
    const { id: other } = await db.call('group_create', {
      p_session: be, p_data: { name: 'Pune pals', exchange_date: inDays(10), country: 'India' },
    });
    expect((await db.call('group_get', { p_session: be, p_group: other })).group.country).toBe('India');
  });

  it('new people can set country and avatar while onboarding', async () => {
    const t = await db.signIn('in@test.example', { name: 'Indu' });
    await db.call('onboarding_complete', {
      p_session: t, p_display_name: 'Indu', p_department: 'Sales', p_avatar_emoji: '⛄',
      p_analytics_opt_out: false, p_country: 'India', p_avatar_bg: 'pine', p_avatar_sticker: '✨',
    });
    expect(await db.call('me', { p_session: t })).toMatchObject({ country: 'India', avatar_bg: 'pine', onboarded: true });
  });

  it('the company page counts groups and people per country, ignoring case', async () => {
    const a = await db.signIn('ctry-a@test.example');
    const b = await db.signIn('ctry-b@test.example');
    await groupWith(db, a, [b], { name: 'Ghent gifts', country: 'Belgium' });
    await groupWith(db, b, [a], { name: 'Liège lot', country: 'belgium' });
    const dash = await db.call('dashboard', { p_session: a });
    const belgium = dash.countries.find((c: { country: string }) => c.country.toLowerCase() === 'belgium');
    expect(belgium.groups).toBeGreaterThanOrEqual(2);
    expect(dash.headline.countries).toBeGreaterThanOrEqual(1);
    expect(dash.headline.active_groups).toBeGreaterThanOrEqual(2);
  });

  it('members see each other’s avatar style', async () => {
    const org = await db.signIn('sty-org@test.example');
    const m = await db.signIn('sty-m@test.example');
    await db.call('profile_update', {
      p_session: m, p_display_name: 'Styled', p_department: null, p_avatar_emoji: '🐧', p_avatar_bg: 'berry', p_avatar_sticker: '🎄',
    });
    const id = await groupWith(db, org, [m]);
    const view = await db.call('group_get', { p_session: org, p_group: id });
    expect(view.members.find((x: Row) => x.display_name === 'Styled')).toMatchObject({ avatar_bg: 'berry', avatar_sticker: '🎄' });
  });
});

describe('the draw date and the scheduler', () => {
  it('organisers can set the draw date from the group page', async () => {
    const org = await db.signIn('dd-org@test.example');
    const m = await db.signIn('dd-m@test.example');
    const id = await groupWith(db, org, [m], { exchange_date: inDays(10) });
    await db.call('group_set_draw_date', { p_session: org, p_group: id, p_draw_date: inDays(5) });
    expect((await db.call('group_get', { p_session: org, p_group: id })).group.draw_date).toBe(inDays(5));
    await expect(db.call('group_set_draw_date', { p_session: org, p_group: id, p_draw_date: inDays(-1) })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(db.call('group_set_draw_date', { p_session: org, p_group: id, p_draw_date: inDays(11) })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(db.call('group_set_draw_date', { p_session: m, p_group: id, p_draw_date: inDays(4) })).rejects.toMatchObject({ code: 'forbidden' });
    await db.call('group_set_draw_date', { p_session: org, p_group: id, p_draw_date: null });
    expect((await db.call('group_get', { p_session: org, p_group: id })).group.draw_date).toBeNull();
  });

  it('a failed automatic draw tells the organiser once and stops retrying', async () => {
    const org = await db.signIn('df-org@test.example');
    const id = await groupWith(db, org, [], { draw_date: inDays(2) });
    await db.sql(`update app.groups set draw_date = current_date where id = $1`, [id]);
    const out = await db.sql('select app.run_scheduled() as r');
    expect(out[0].r.draw_failed).toBeGreaterThanOrEqual(1);
    const view = await db.call('group_get', { p_session: org, p_group: id });
    expect(view.group.status).toBe('open');
    expect(view.group.draw_date).toBeNull();
    expect((await notes(org)).filter((n) => n.kind === 'draw_failed')).toHaveLength(1);
  });

  it('open groups whose exchange date passed are closed', async () => {
    const org = await db.signIn('exp-org@test.example');
    const m = await db.signIn('exp-m@test.example');
    const id = await groupWith(db, org, [m]);
    await db.sql(`update app.groups set exchange_date = current_date - 1 where id = $1`, [id]);
    await db.sql('select app.run_scheduled()');
    expect((await db.call('group_get', { p_session: m, p_group: id })).group.status).toBe('cancelled');
    expect(await dashGroup(m, id)).toBeUndefined();
  });

  it('the group page reports how ready the group is to draw', async () => {
    const org = await db.signIn('rd-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`rd-${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('preferences_update', { p_session: ms[0], p_prefs: { wishlist: 'Warm socks' } });
    const view = await db.call('group_get', { p_session: org, p_group: id });
    expect(view.readiness).toEqual({ participants: 3, with_wishlist: 1 });
  });
});
