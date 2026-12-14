import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith, inDays } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const update = (t: string, g: string, data: Record<string, unknown>) =>
  db.call('group_update', { p_session: t, p_group: g, p_data: data });
const notes = async (t: string) =>
  ((await db.call('notifications_list', { p_session: t })) as { kind: string; body: string }[]).filter((n) => n.kind === 'group_updated');

describe('editing a group after the draw', () => {
  it('lets the organiser change the details, and tells the others about a new date or budget', async () => {
    const org = await db.signIn('ed-org@test.example');
    const ms = await Promise.all([1, 2, 3].map((i) => db.signIn(`ed${i}@test.example`)));
    const id = await groupWith(db, org, ms, { name: 'Elves', budget_min: 10, budget_max: 20, currency: 'EUR' });
    await db.call('group_draw', { p_session: org, p_group: id });
    const before = (await view(org, id)).group;

    // The edit form sends every field; the locked ones arrive unchanged.
    const newDate = inDays(20);
    await update(org, id, {
      name: 'Merry Elves', description: 'Meet in the kitchen', emoji: '🎄', department: 'Sales', country: 'Belgium',
      budget_min: '15', budget_max: '25', currency: 'EUR', exchange_date: newDate,
      private: before.private, open_to_all: before.open_to_all, reveal_mode: before.reveal_mode,
      draw_date: before.draw_date ?? '', signup_deadline: before.signup_deadline ?? '', max_participants: before.max_participants ?? '',
    });
    const after = (await view(org, id)).group;
    expect(after).toMatchObject({ name: 'Merry Elves', description: 'Meet in the kitchen', emoji: '🎄', department: 'Sales', exchange_date: newDate, status: 'drawn' });
    expect(Number(after.budget_min)).toBe(15);
    expect(Number(after.budget_max)).toBe(25);

    // Pairings are untouched.
    expect((await view(ms[0], id)).assignment).toBeTruthy();

    // One update for everyone else, naming both changes; none for the organiser.
    const got = await notes(ms[0]);
    expect(got).toHaveLength(1);
    expect(got[0].body).toContain('Merry Elves');
    expect(got[0].body).toContain('exchange is now on');
    expect(got[0].body).toContain('15–25 EUR');
    expect(await notes(org)).toHaveLength(0);

    // A rename alone doesn't send an update.
    await update(org, id, { name: 'Merriest Elves' });
    expect(await notes(ms[0])).toHaveLength(1);
  });

  it('keeps who can join and the secret fixed, and only organisers can edit', async () => {
    const org = await db.signIn('ed2-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`ed2-${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('group_draw', { p_session: org, p_group: id });

    for (const data of [{ private: true }, { open_to_all: true }, { reveal_mode: 'after_unwrap' }, { draw_date: inDays(3) }, { signup_deadline: inDays(2) }, { max_participants: 10 }]) {
      await expect(update(org, id, data)).rejects.toMatchObject({ code: 'wrong_stage' });
    }
    await expect(update(ms[0], id, { name: 'Mine now' })).rejects.toBeTruthy();
    await expect(update(org, id, { exchange_date: inDays(-1) })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(update(org, id, { budget_min: 30, budget_max: 10 })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(update(org, id, { name: '  ' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('still allows a rename once the exchange day has passed, but not after the group closes', async () => {
    const org = await db.signIn('ed3-org@test.example');
    const ms = await Promise.all([1, 2].map((i) => db.signIn(`ed3-${i}@test.example`)));
    const id = await groupWith(db, org, ms);
    await db.call('group_draw', { p_session: org, p_group: id });
    await db.sql('update app.groups set exchange_date = current_date - 2 where id = $1', [id]);

    const g = (await view(org, id)).group;
    await update(org, id, { name: 'Late Elves', exchange_date: g.exchange_date });
    expect((await view(org, id)).group.name).toBe('Late Elves');

    await db.call('group_complete', { p_session: org, p_group: id });
    await expect(update(org, id, { name: 'Too late' })).rejects.toMatchObject({ code: 'wrong_stage' });
  });
});
