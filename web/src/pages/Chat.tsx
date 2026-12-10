import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { rpc, type ChatThread, type ChatWith, type GroupDetail } from '../api';
import { pageCache } from '../cache';
import { relativeTime } from '../format';
import { Link } from '../router';
import { Button, Dialog, LoadError, Notice, PersonAvatar, errorText, useLoad, useToast, Emoji } from '../ui';
import { CardSkeleton } from '../components/Skeleton';

/** How often to look for new messages while the conversation is open. */
const POLL_MS = 10_000;

/** A conversation with the person you gift, or with your (anonymous) Santa. */
export function ChatPage({ groupId, with: w }: { groupId: string; with: ChatWith }) {
  const toast = useToast();
  const key = `chat:${groupId}:${w}`;
  const thread = useLoad(() => rpc<ChatThread>('chat_get', { p_group: groupId, p_with: w }), [groupId, w], key);
  const t = thread.data;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = t?.messages.length ?? 0;

  // Opening the conversation reads it: clear the dot on the group page.
  useEffect(() => {
    if (!t) return;
    const cached = pageCache.get<GroupDetail>(`group:${groupId}`);
    if (cached?.chat && cached.chat.unread[w]) {
      pageCache.set(`group:${groupId}`, { ...cached, chat: { ...cached.chat, unread: { ...cached.chat.unread, [w]: 0 } } });
    }
    pageCache.drop('groups_mine');
  }, [t, groupId, w]);

  // Look for new messages now and then while the page is visible.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') thread.reload().catch(() => undefined);
    };
    const id = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [thread.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      thread.setData(await rpc<ChatThread>('chat_send', { p_group: groupId, p_with: w, p_body: body }));
      setText('');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setSending(false);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  async function report(id: string) {
    try {
      await rpc('chat_report', { p_group: groupId, p_message: id });
      if (t) thread.setData({ ...t, messages: t.messages.filter((m) => m.id !== id) });
      toast('Message hidden and reported.', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setReporting(null);
    }
  }

  const toSanta = w === 'santa';
  const title = toSanta
    ? t?.other ? `${t.other.display_name}, your Secret Santa` : 'Your Secret Santa'
    : t?.other ? t.other.display_name : 'The person you gift';

  return (
    <div className="narrow chat-page">
      <p className="eyebrow">
        <Link to={`/g/${groupId}`}>{t ? `${t.group.emoji} ${t.group.name}` : 'Back to the group'}</Link>
      </p>
      <header className="chat-head">
        {toSanta && !t?.other ? <span className="santa-mask lg" aria-hidden><Emoji e="🎅" /></span> : t?.other ? <PersonAvatar p={t.other} size="lg" /> : null}
        <div>
          <h1>{title}</h1>
          <p className="muted">
            {toSanta
              ? t?.other ? 'The exchange is over, so now you know!' : 'They know who you are. You’ll find out who they are at the reveal.'
              : 'You’re their Secret Santa. They see your messages as coming from “your Secret Santa”, never your name.'}
          </p>
        </div>
      </header>

      {thread.error && !t ? <LoadError error={thread.error} retry={thread.reload} /> : null}
      {!t && thread.loading ? <CardSkeleton lines={4} /> : null}

      {t ? (
        <section className="card chat-card">
          {t.messages.length === 0 ? (
            <p className="muted center chat-empty">
              {toSanta
                ? 'No messages yet. Say hi, ask for a hint, or tell them your shoe size!'
                : 'No messages yet. Ask about sizes, allergies or favourite colours, without giving yourself away.'}
            </p>
          ) : (
            <ol className="chat-list" aria-live="polite">
              {t.messages.map((m) => (
                <li key={m.id} className={`chat-msg ${m.mine ? 'mine' : 'theirs'}`}>
                  <span className="chat-who">{m.mine ? 'You' : toSanta ? (t.other?.display_name ?? 'Your Santa') : (t.other?.display_name ?? 'Them')}</span>
                  <span className="chat-bubble">{m.body}</span>
                  <span className="chat-meta">
                    {relativeTime(m.at)}
                    {!m.mine && t.can_send ? (
                      <>
                        {' · '}
                        <button type="button" className="link" onClick={() => setReporting(m.id)}>Report</button>
                      </>
                    ) : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <div ref={end} />
          {t.can_send ? (
            <form className="chat-compose" onSubmit={send}>
              <label htmlFor="chat-text" className="sr-only">Your message</label>
              <textarea
                id="chat-text" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
                placeholder={toSanta ? 'Message your Secret Santa…' : `Message ${t.other?.display_name.split(' ')[0] ?? 'them'} anonymously…`}
              />
              <Button type="submit" loading={sending} disabled={!text.trim()}>Send</Button>
              {text.length > 900 ? <span className="small muted">{1000 - text.length} left</span> : null}
            </form>
          ) : (
            <Notice kind="info">The exchange is over, so this conversation is read-only. It’s deleted 30 days after the group closed.</Notice>
          )}
        </section>
      ) : null}

      <p className="small muted center">
        Messages here are only between the two of you. Be kind: anything hurtful can be reported, which hides it.
      </p>

      <Dialog open={reporting !== null} onClose={() => setReporting(null)} title="Report this message?">
        <p>It will be hidden from this conversation, and the report is logged for the app’s admins. The sender isn’t told.</p>
        <div className="row">
          <Button variant="danger" onClick={() => reporting && report(reporting)}>Hide and report</Button>
          <Button variant="ghost" onClick={() => setReporting(null)}>Cancel</Button>
        </div>
      </Dialog>
    </div>
  );
}
