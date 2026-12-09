import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const prefs = (t: string, p: Record<string, unknown>) => db.call('preferences_update', { p_session: t, p_prefs: p });
const mark = (t: string, g: string, what: string, value = true) =>
  db.call('gift_mark', { p_session: t, p_group: g, p_what: what, p_value: value });
const note = (t: string, g: string, kind: string, text: string | null) =>
  db.call('gift_note_set', { p_session: t, p_group: g, p_kind: kind, p_text: text });
const guess = (t: string, g: string, who: string | null) =>
  db.call('guess_set', { p_session: t, p_group: g, p_user: who });

/** Four people in a drawn group, with a map of who gives to whom (by token). */
async function drawnGroup(prefix: string, data: Record<string, unknown> = {}) {
  const tokens = await Promise.all(
    ['A', 'B', 'C', 'D'].map((n) => db.signIn(`${prefix}-${n.toLowerCase()}@test.example`, { name: `${prefix} ${n}` })),
  );
  const [org, ...rest] = tokens;
  const id = await groupWith(db, org, rest, data);
  await db.call('group_draw', { p_session: org, p_group: id });
  const ids = await Promise.all(tokens.map((t) => db.userId(t)));
  const byId = new Map(ids.map((u, i) => [u, tokens[i]]));
  const rows = (await db.sql('select giver_id, receiver_id from app.assignments where group_id = $1', [id])) as {
    giver_id: string; receiver_id: string;
  }[];
  const santaOf = new Map<string, string>(); // receiver token -> giver token
  for (const r of rows) santaOf.set(byId.get(r.receiver_id)!, byId.get(r.giver_id)!);
  return { id, tokens, org, ids, byId, santaOf, idOf: (t: string) => ids[tokens.indexOf(t)] };
}

describe('wishlist links', () => {
  it('keeps up to 5 clean https links, shows them to the Santa only', async () => {
    const g = await drawnGroup('ln');
    const [a] = g.tokens;
    const saved = await prefs(a, {
      wishlist: 'Socks',
      links: [' https://www.flipkart.com/item?id=1 ', 'https://amazon.de/dp/B0', '', 'https://www.flipkart.com/item?id=1'],
    });
    expect(saved.links).toEqual(['https://www.flipkart.com/item?id=1', 'https://amazon.de/dp/B0']);

    // Only the person who draws A sees them, inside A's preferences.
    const santa = g.santaOf.get(a)!;
    const v = await view(santa, g.id);
    expect(v.assignment.receiver.preferences.links).toEqual(saved.links);
    const other = g.tokens.find((t) => t !== a && t !== santa)!;
    expect(JSON.stringify(await view(other, g.id))).not.toContain('flipkart');

    // An older page that does not send links leaves them alone.
    expect((await prefs(a, { wishlist: 'Socks, tea' })).links).toEqual(saved.links);
    // Links alone count as a wishlist.
    await prefs(a, { wishlist: '', likes: '', links: saved.links });
    expect((await view(a, g.id)).me.has_wishlist).toBe(true);
    expect((await prefs(a, { links: [] })).links).toEqual([]);
  });

  it('refuses anything that is not a plain https web address', async () => {
    const t = await db.signIn('ln-bad@test.example');
    for (const bad of ['http://shop.example/x', 'javascript:alert(1)', 'https://', 'ftp://x.y', 'https://exa mple.com', 'flipkart.com']) {
      await expect(prefs(t, { links: [bad] })).rejects.toMatchObject({ code: 'bad_request' });
    }
    await expect(prefs(t, { links: ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4', 'https://a.com/5', 'https://a.com/6'] }))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(prefs(t, { links: 'https://a.com' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(prefs(t, { links: ['https://a.com/' + 'x'.repeat(600)] })).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('what I got, thank-you notes and the gift feed', () => {
  it('lists gifts in the order they arrive, naming givers only when pairings are visible', async () => {
    const g = await drawnGroup('nt');
    expect((await view(g.org, g.id)).group.reveal_mode).toBe('at_close');
    const [a, b, c, d] = g.tokens;

    await expect(note(a, g.id, 'got', 'Socks')).rejects.toMatchObject({ code: 'not_received' });
    await mark(b, g.id, 'received');
    await note(b, g.id, 'got', '  Fluffy socks 🧦  ');
    await mark(a, g.id, 'received');
    await expect(note(a, g.id, 'got', 'x'.repeat(141))).rejects.toMatchObject({ code: 'bad_request' });

    const feed = (await view(c, g.id)).gift_feed;
    expect(feed.map((f: { receiver: string }) => f.receiver)).toEqual(['nt B', 'nt A']);
    expect(feed[0].note).toBe('Fluffy socks 🧦');
    expect(feed[1].note).toBeNull();
    // Secret until the end: no givers yet.
    expect(feed.every((f: { giver: string | null }) => f.giver === null)).toBe(true);
    expect((await view(b, g.id)).my_gift).toMatchObject({ received: true, note: 'Fluffy socks 🧦', thanks: null });

    // Thank-you: only the Santa sees it, and gets an update the first time.
    await note(b, g.id, 'thanks', 'Thank you, mystery elf!');
    const santa = g.santaOf.get(b)!;
    expect((await view(santa, g.id)).assignment.thanks).toBe('Thank you, mystery elf!');
    const notes = (await db.call('notifications_list', { p_session: santa })) as { kind: string }[];
    expect(notes.filter((n) => n.kind === 'thanks')).toHaveLength(1);
    await note(b, g.id, 'thanks', 'Thank you again!');
    expect(((await db.call('notifications_list', { p_session: santa })) as { kind: string }[])
      .filter((n) => n.kind === 'thanks')).toHaveLength(1);
    for (const t of [a, c, d].filter((x) => x !== santa)) {
      expect(JSON.stringify(await view(t, g.id))).not.toContain('Thank you again');
    }

    // Once everyone has their gift the group completes and givers are named.
    await mark(c, g.id, 'received');
    await mark(d, g.id, 'received');
    const done = await view(a, g.id);
    expect(done.group.status).toBe('completed');
    expect(done.gift_feed.every((f: { giver: string | null }) => typeof f.giver === 'string')).toBe(true);
    // Notes can still be added after the close.
    await note(c, g.id, 'got', 'A book');
    expect((await view(a, g.id)).gift_feed.find((f: { receiver: string }) => f.receiver === 'nt C').note).toBe('A book');

    const exported = await db.call('my_data_export', { p_session: b });
    expect(exported.gift_notes[0]).toMatchObject({ what_i_got: 'Fluffy socks 🧦', thanks_to_my_santa: 'Thank you again!' });
  });

  it('names givers straight away for people who have unwrapped in "after unwrap" groups', async () => {
    const g = await drawnGroup('nu', { reveal_mode: 'after_unwrap' });
    const [a, b] = g.tokens;
    await mark(b, g.id, 'received');
    expect((await view(a, g.id)).gift_feed[0].giver).toBeNull();
    await mark(a, g.id, 'revealed');
    expect((await view(a, g.id)).gift_feed[0].giver).toBe((await view(g.santaOf.get(b)!, g.id)).members.find((m: { is_me: boolean }) => m.is_me).display_name);
  });

  it('only the receiver can write their notes, and only in their own groups', async () => {
    const g = await drawnGroup('np');
    const outsider = await db.signIn('np-out@test.example');
    await expect(note(outsider, g.id, 'got', 'hi')).rejects.toBeTruthy();
    await expect(note(g.tokens[0], g.id, 'bogus', 'hi')).rejects.toBeTruthy();
    // Through the one-trip dispatcher too.
    await mark(g.tokens[0], g.id, 'received');
    const { view: v } = await db.call('group_do', {
      p_session: g.tokens[0], p_fn: 'gift_note_set', p_args: { p_group: g.id, p_kind: 'got', p_text: 'Candles' },
    });
    expect(v.my_gift.note).toBe('Candles');
  });
});

describe('guess your Santa', () => {
  it('takes guesses while the pairings are secret and scores them at the end', async () => {
    const g = await drawnGroup('gs');
    const [a, b, c, d] = g.tokens;
    const santaA = g.santaOf.get(a)!;
    const wrongForB = g.tokens.find((t) => t !== b && t !== g.santaOf.get(b))!;

    await expect(guess(a, g.id, g.idOf(a))).rejects.toMatchObject({ code: 'bad_request' });
    await guess(a, g.id, g.idOf(santaA));
    await guess(b, g.id, g.idOf(wrongForB));
    await guess(c, g.id, g.idOf(a));
    await guess(c, g.id, null); // changed their mind

    const mid = await view(a, g.id);
    expect(mid.guess).toEqual({ guessed_id: g.idOf(santaA), open: true, correct: null });
    expect(mid.guesses).toEqual({ made: 2, correct: null, sherlocks: null });
    expect((await view(c, g.id)).guess.guessed_id).toBeNull();

    for (const t of [a, b, c, d]) await mark(t, g.id, 'received');
    const end = await view(a, g.id);
    expect(end.group.status).toBe('completed');
    expect(end.guess).toMatchObject({ open: false, correct: true });
    expect((await view(b, g.id)).guess.correct).toBe(false);
    expect(end.guesses).toEqual({ made: 2, correct: 1, sherlocks: ['gs A'] });
    await expect(guess(d, g.id, g.idOf(a))).rejects.toBeTruthy();
    expect((await db.call('my_data_export', { p_session: a })).santa_guesses).toHaveLength(1);
  });

  it('closes once you can see the pairings, and resets when your Santa changes', async () => {
    const g = await drawnGroup('gr', { reveal_mode: 'after_unwrap' });
    const [a, b, c, d] = g.tokens;
    await guess(a, g.id, g.idOf(b));
    await mark(a, g.id, 'revealed');
    await expect(guess(a, g.id, g.idOf(c))).rejects.toMatchObject({ code: 'wrong_stage' });
    expect((await view(a, g.id)).guess.open).toBe(false);

    // When d's pairing goes (their Santa left, or a re-draw), d's guess goes too.
    await guess(d, g.id, g.idOf(b));
    await guess(c, g.id, g.idOf(b));
    await db.sql('delete from app.assignments where group_id = $1 and receiver_id = $2', [g.id, g.idOf(d)]);
    const left = (await db.sql('select guesser_id from app.guesses where group_id = $1', [g.id])) as { guesser_id: string }[];
    expect(left.map((r) => r.guesser_id).sort()).toEqual([g.idOf(a), g.idOf(c)].sort());
  });
});
