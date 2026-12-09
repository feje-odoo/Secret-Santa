import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestDb, groupWith } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => db?.close());

const get = (t: string, g: string, w: string) => db.call('chat_get', { p_session: t, p_group: g, p_with: w });
const send = (t: string, g: string, w: string, body: string) =>
  db.call('chat_send', { p_session: t, p_group: g, p_with: w, p_body: body });
const view = (t: string, g: string) => db.call('group_get', { p_session: t, p_group: g });
const notes = async (t: string) => (await db.call('notifications_list', { p_session: t })) as { kind: string; body: string }[];

async function drawn(prefix: string) {
  const tokens = await Promise.all(['A', 'B', 'C', 'D'].map((n) => db.signIn(`${prefix}-${n}@test.example`, { name: `${prefix} ${n}` })));
  const gid = await groupWith(db, tokens[0], tokens.slice(1));
  const uid = await Promise.all(tokens.map((t) => db.userId(t)));
  await expect(get(tokens[1], gid, 'giftee')).rejects.toMatchObject({ code: 'wrong_stage' });
  await db.call('group_draw', { p_session: tokens[0], p_group: gid });
  const rows = (await db.sql('select giver_id, receiver_id from app.assignments where group_id = $1', [gid])) as { giver_id: string; receiver_id: string }[];
  const tok = (id: string) => tokens[uid.indexOf(id)];
  const giftOf = (t: string) => tok(rows.find((r) => r.giver_id === uid[tokens.indexOf(t)])!.receiver_id);
  const santaOf = (t: string) => tok(rows.find((r) => r.receiver_id === uid[tokens.indexOf(t)])!.giver_id);
  return { gid, tokens, uid, giftOf, santaOf };
}

describe('chat between a Santa and the person they gift', () => {
  it('keeps the Santa anonymous, counts unread messages and notifies once per batch', async () => {
    const { gid, tokens, giftOf } = await drawn('ch');
    const santa = tokens[1];
    const kid = giftOf(santa);

    const first = await send(santa, gid, 'giftee', '  Any allergies I should know about?  ');
    expect(first.messages).toEqual([expect.objectContaining({ mine: true, body: 'Any allergies I should know about?' })]);
    expect(first.other.display_name).toBeTruthy(); // the Santa knows who they gift
    await send(santa, gid, 'giftee', 'Also: tea or coffee?');

    // The receiver sees it in their "my Santa" conversation, without a name.
    expect((await view(kid, gid)).chat).toEqual({ open: true, unread: { giftee: 0, santa: 2 } });
    expect((await notes(kid)).filter((n) => n.kind === 'chat')).toHaveLength(1);
    const inbox = await get(kid, gid, 'santa');
    expect(inbox.other).toBeNull();
    expect(inbox.messages.map((m: { mine: boolean }) => m.mine)).toEqual([false, false]);
    expect(JSON.stringify(inbox)).not.toContain('ch B');
    expect((await view(kid, gid)).chat.unread.santa).toBe(0);
    expect((await db.call('groups_mine', { p_session: kid })).find((g: { id: string }) => g.id === gid).unread_messages).toBe(0);

    // The reply reaches the Santa, who gets one update.
    await send(kid, gid, 'santa', 'Tea please! And no nuts.');
    expect((await view(santa, gid)).chat.unread.giftee).toBe(1);
    expect((await db.call('groups_mine', { p_session: santa })).find((g: { id: string }) => g.id === gid).unread_messages).toBe(1);
    const santaNotes = (await notes(santa)).filter((n) => n.kind === 'chat');
    expect(santaNotes).toHaveLength(1);
    const thread = await get(santa, gid, 'giftee');
    expect(thread.messages.map((m: { mine: boolean; body: string }) => [m.mine, m.body])).toEqual([
      [true, 'Any allergies I should know about?'],
      [true, 'Also: tea or coffee?'],
      [false, 'Tea please! And no nuts.'],
    ]);

    // Nobody else can read it.
    const others = tokens.filter((t) => t !== santa && t !== kid);
    for (const t of others) {
      for (const w of ['giftee', 'santa']) {
        const r = await get(t, gid, w);
        expect(JSON.stringify(r)).not.toContain('allergies');
      }
    }
    const outsider = await db.signIn('ch-out@test.example');
    await expect(get(outsider, gid, 'santa')).rejects.toBeTruthy();

    // Validation.
    await expect(send(santa, gid, 'giftee', '   ')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(send(santa, gid, 'giftee', 'x'.repeat(1001))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(send(santa, gid, 'bogus', 'hi')).rejects.toMatchObject({ code: 'bad_request' });

    // Export includes it, without naming the Santa.
    const ex = await db.call('my_data_export', { p_session: kid });
    expect(ex.messages).toHaveLength(3);
    expect(JSON.stringify(ex.messages)).not.toContain('ch B');
  });

  it('lets the receiver report (hide) a message', async () => {
    const { gid, tokens, giftOf } = await drawn('cr');
    const santa = tokens[2];
    const kid = giftOf(santa);
    await send(santa, gid, 'giftee', 'something rude');
    const msg = (await get(kid, gid, 'santa')).messages[0];
    // You can't report your own message.
    await expect(db.call('chat_report', { p_session: santa, p_group: gid, p_message: msg.id })).rejects.toMatchObject({ code: 'not_found' });
    await db.call('chat_report', { p_session: kid, p_group: gid, p_message: msg.id });
    expect((await get(kid, gid, 'santa')).messages).toHaveLength(0);
    expect((await get(santa, gid, 'giftee')).messages).toHaveLength(0);
    const audit = (await db.sql(`select count(*)::int as n from app.audit_log where action = 'message_reported'`)) as { n: number }[];
    expect(audit[0].n).toBe(1);
  });

  it('pauses during a re-draw, which clears conversations; read-only once closed', async () => {
    const { gid, tokens } = await drawn('cd');
    const santa = tokens[1];
    await send(santa, gid, 'giftee', 'hello');
    await send(tokens[2], gid, 'giftee', 'hi there');

    // Someone (not tokens[1] or tokens[2], and not the organiser) leaves.
    const leaver = tokens[3];
    await db.call('group_leave', { p_session: leaver, p_group: gid });
    expect((await view(santa, gid)).chat.open).toBe(false);
    await expect(send(santa, gid, 'giftee', 'still there?')).rejects.toMatchObject({ code: 'wrong_stage' });
    await db.call('group_draw', { p_session: tokens[0], p_group: gid });
    const n = (await db.sql('select count(*)::int as n from app.messages where group_id = $1', [gid])) as { n: number }[];
    expect(n[0].n).toBe(0);

    // Close the exchange: messages can be read, not sent; the Santa is named.
    await send(tokens[1], gid, 'giftee', 'after the re-draw');
    await db.sql(`update app.groups set exchange_date = current_date where id = $1`, [gid]);
    await db.call('group_complete', { p_session: tokens[0], p_group: gid });
    // Pairings changed in the re-draw: look them up again.
    const [row] = (await db.sql('select u.display_name as kid from app.assignments a join app.users u on u.id = a.receiver_id where a.group_id = $1 and a.giver_id = $2',
      [gid, await db.userId(tokens[1])])) as { kid: string }[];
    const kid = tokens[['cd A', 'cd B', 'cd C', 'cd D'].indexOf(row.kid)];
    const closed = await get(kid, gid, 'santa');
    expect(closed.can_send).toBe(false);
    expect(closed.other.display_name).toBe('cd B');
    expect(closed.messages.map((m: { body: string }) => m.body)).toEqual(['after the re-draw']);
    await expect(send(kid, gid, 'santa', 'thanks!')).rejects.toMatchObject({ code: 'wrong_stage' });

    // Deleted 30 days after the close.
    await db.sql(`update app.groups set completed_at = now() - interval '31 days' where id = $1`, [gid]);
    await db.sql('select app.run_scheduled()');
    const after = (await db.sql('select count(*)::int as n from app.messages where group_id = $1', [gid])) as { n: number }[];
    expect(after[0].n).toBe(0);
  });
});
