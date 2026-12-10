import { useState } from 'react';
import { groupDo, rpc, type RevealMode } from '../api';
import { pageCache } from '../cache';
import { CardSkeleton } from '../components/Skeleton';
import { budget, countdown, formatDate } from '../format';
import { Link, navigate } from '../router';
import { Button, Empty, Notice, errorText, useLoad, Emoji } from '../ui';

type Preview = {
  id: string; name: string; description: string; emoji: string; department: string | null;
  budget_min: number | null; budget_max: number | null; currency: string; exchange_date: string;
  draw_date: string | null; signup_deadline: string | null; status: string; members: number;
  max_participants: number | null; organisers: string[]; already_member: boolean;
  reveal_mode: RevealMode;
  /** Why nobody new can join right now (newer servers), or null. */
  join_blocker?: string | null;
  needs_redraw?: boolean;
};

export function Join({ kind, token }: { kind: string; token: string }) {
  const { data, error, loading } = useLoad(() => rpc<Preview>('group_preview', { p_kind: kind, p_token: token }), [kind, token]);
  const [busy, setBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  if (loading) return <div className="narrow"><CardSkeleton lines={6} /></div>;
  if (error || !data) {
    return (
      <div className="narrow">
        <Empty icon="🔗" title="This invite doesn’t work any more">
          <p>{errorText(error)}</p>
          <Link to="/" className="btn btn-secondary">See all groups</Link>
        </Empty>
      </div>
    );
  }

  const full = data.max_participants != null && data.members >= data.max_participants;
  const closed = data.join_blocker !== undefined
    ? Boolean(data.join_blocker) && !full
    : data.status !== 'open' || (data.signup_deadline != null && data.signup_deadline < new Date().toISOString().slice(0, 10));
  const filling = data.status === 'drawn' && data.needs_redraw;

  async function join() {
    setBusy(true);
    setJoinError(null);
    try {
      const { result, view } = await groupDo<{ id: string }>('group_join', { p_kind: kind, p_token: token });
      if (view) pageCache.set(`group:${result.id}`, view);
      navigate(`/g/${result.id}`, { replace: true });
    } catch (e) {
      setJoinError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <div className="card card-tag invite-card">
        <span className="tag-hole" aria-hidden />
        <p className="eyebrow">You’re invited</p>
        <div className="invite-title">
          <span className="invite-emoji" aria-hidden><Emoji e={data.emoji} /></span>
          <h1>{data.name}</h1>
        </div>
        {data.description ? <p className="lede">{data.description}</p> : null}
        <dl className="facts">
          <div><dt>Exchange</dt><dd>{formatDate(data.exchange_date)} <span className="muted">({countdown(data.exchange_date)})</span></dd></div>
          <div><dt>Budget</dt><dd>{budget(data.budget_min, data.budget_max, data.currency)}</dd></div>
          <div><dt>People</dt><dd>{data.members}{data.max_participants ? ` of ${data.max_participants}` : ''}</dd></div>
          {data.organisers.length ? <div><dt>Organised by</dt><dd>{data.organisers.join(', ')}</dd></div> : null}
          {data.draw_date ? <div><dt>Draw</dt><dd>{formatDate(data.draw_date)}</dd></div> : null}
          <div><dt>Matches</dt><dd>{data.reveal_mode === 'at_close' ? 'Secret until the exchange closes' : 'Everyone sees who has whom after unwrapping their own'}</dd></div>
        </dl>
        {data.already_member ? (
          <>
            <Notice kind="success">You’re already in this group.</Notice>
            <Link to={`/g/${data.id}`} className="btn btn-primary btn-block">Open the group</Link>
          </>
        ) : closed ? (
          <Notice kind="info">{data.join_blocker ?? (data.status === 'open' ? 'Sign-ups for this group have closed.' : 'The draw has already happened, so this group is no longer taking new people.')}</Notice>
        ) : full ? (
          <Notice kind="info">This group is full.</Notice>
        ) : (
          <>
            {joinError ? <Notice kind="error">{joinError}</Notice> : null}
            {filling ? <Notice kind="info">Names were drawn, but someone left, so a spot opened up. Join now and you’ll be in the re-draw.</Notice> : null}
            <Button block onClick={join} loading={busy}>Join {data.name}</Button>
            <p className="fine center">You can leave any time. Leaving after the draw means it has to be re-run.</p>
          </>
        )}
      </div>
    </div>
  );
}
