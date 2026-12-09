import { useEffect, useRef, useState } from 'react';
import { rpc, type GroupDetail, type Member } from '../api';
import { track } from '../analytics';
import { celebrate } from '../components/confetti';
import { InvitePanel } from '../components/InvitePanel';
import { Reveal } from '../components/Reveal';
import { pageCache } from '../cache';
import { budget, countdown, daysUntil, formatDate, relativeTime, todayIso } from '../format';
import { Link, navigate } from '../router';
import {
  Avatar, Button, Dialog, LoadError, Notice, PersonAvatar, Ribbon, Spinner, StatusPill, errorText, useLoad, useToast,
} from '../ui';

export function GroupPage({ id }: { id: string }) {
  const { data, error, loading, reload, setData } = useLoad(() => rpc<GroupDetail>('group_get', { p_group: id }), [id], `group:${id}`);

  if (loading && !data) return <Spinner />;
  if (error && !data) {
    return (
      <div className="narrow">
        <LoadError error={error} retry={reload} />
        <Link to="/groups">Back to my groups</Link>
      </div>
    );
  }
  if (!data) return null;
  return <GroupView d={data} reload={reload} setData={setData} />;
}

function GroupView({ d, reload }: { d: GroupDetail; reload: () => Promise<void>; setData: (d: GroupDetail) => void }) {
  const g = d.group;
  const isOrganiser = d.me.role === 'organiser';
  const participants = d.members.filter((m) => m.participating).length;

  return (
    <div className="page group-page">
      <header className="group-hero">
        <span className="group-hero-emoji" aria-hidden>{g.emoji}</span>
        <div className="group-hero-text">
          <p className="eyebrow">
            <Link to="/groups">My groups</Link> <span aria-hidden>/</span> {g.department ?? 'Secret Santa'}
          </p>
          <h1>{g.name}</h1>
          <div className="group-hero-meta">
            <StatusPill status={g.status} needsRedraw={g.needs_redraw} exchangeDate={g.exchange_date} />
            {isOrganiser ? <span className="pill pill-ghost">You organise this</span> : null}
            {g.country ? <span className="pill pill-ghost">📍 {g.country}</span> : null}
          </div>
          {g.description ? <p className="lede">{g.description}</p> : null}
        </div>
      </header>

      <dl className="facts facts-strip">
        <div><dt>Exchange</dt><dd>{formatDate(g.exchange_date)}<span className="muted"> · {countdown(g.exchange_date)}</span></dd></div>
        <div><dt>Budget</dt><dd>{budget(g.budget_min, g.budget_max, g.currency)}</dd></div>
        <div><dt>People</dt><dd>{d.members.length}{g.max_participants ? ` / ${g.max_participants}` : ''}</dd></div>
        {g.status === 'open' ? (
          <div><dt>Names drawn</dt><dd>{g.draw_date ? `${formatDate(g.draw_date)} (automatic)` : 'When the organiser is ready'}</dd></div>
        ) : null}
        {g.signup_deadline && g.status === 'open' ? <div><dt>Sign up by</dt><dd>{formatDate(g.signup_deadline)}</dd></div> : null}
      </dl>

      {g.status !== 'cancelled' ? <DrawSteps d={d} /> : null}

      {g.status === 'cancelled' ? <Notice kind="info">This group was cancelled.</Notice> : null}
      {g.needs_redraw ? (
        <Notice kind="warn">
          Someone left after the draw, so the pairings need to be redone.{' '}
          {isOrganiser ? 'Re-run the draw below.' : 'Your organiser has been asked to re-run it.'}
        </Notice>
      ) : null}

      <div className="group-layout">
        <div className="group-main">
          {isOrganiser && g.status === 'open' ? <RequestsCard d={d} reload={reload} /> : null}
          {g.status === 'open' && isOrganiser ? <DrawPlanner d={d} participants={participants} reload={reload} /> : null}
          {g.status === 'open' && !isOrganiser ? <WhatNext d={d} participants={participants} /> : null}
          {g.needs_redraw && isOrganiser ? <RedrawCard d={d} participants={participants} reload={reload} /> : null}
          {g.status === 'open' ? <InviteCard d={d} reload={reload} /> : null}
          {g.status === 'drawn' && !g.needs_redraw ? <DrawnStage d={d} reload={reload} /> : null}
          {g.status === 'completed' ? <CompletedStage d={d} reload={reload} /> : null}
          {(g.status === 'drawn' || g.status === 'completed') && d.progress.participants > 0 ? (
            <section className="card">
              <h2>Group progress</h2>
              <p className="muted">Counts only. Nobody can see who has done what.</p>
              <Ribbon label="Matches unwrapped" value={d.progress.revealed ?? 0} max={d.progress.participants} />
              <Ribbon label="Gifts bought" value={d.progress.purchased} max={d.progress.participants} />
              <Ribbon label="Gifts handed over" value={d.progress.given} max={d.progress.participants} />
              <Ribbon label="Gifts received" value={d.progress.received} max={d.progress.participants} />
            </section>
          ) : null}
        </div>
        <aside className="group-side">
          <MembersCard d={d} reload={reload} />
          {isOrganiser && g.status !== 'cancelled' && g.status !== 'completed' ? <OrganiserCard d={d} reload={reload} /> : null}
          {g.status === 'open' ? <LeaveCard d={d} /> : null}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

/** Where the group is: gather people, draw names, unwrap and buy, exchange. */
function DrawSteps({ d }: { d: GroupDetail }) {
  const g = d.group;
  const exchangeDay = daysUntil(g.exchange_date) <= 0;
  const current = g.status === 'open' ? 0 : g.status === 'completed' ? 4 : exchangeDay ? 3 : 2;
  const steps = [
    ['Gather people', g.status === 'open' ? `${d.readiness?.participants ?? d.members.length} taking part` : 'Done'],
    ['Draw names', g.status === 'open' ? (g.draw_date ? formatDate(g.draw_date) : 'Organiser decides') : 'Done'],
    ['Unwrap & shop', g.status === 'drawn' && !exchangeDay ? `${d.progress.given} of ${d.progress.participants} given` : current > 2 ? 'Done' : 'After the draw'],
    ['Swap & reveal', g.status === 'completed' ? 'Done 🎉' : formatDate(g.exchange_date)],
  ];
  return (
    <ol className="draw-steps" aria-label="How this group works">
      {steps.map(([title, sub], i) => (
        <li key={title} className={i < current ? 'done' : i === current ? 'current' : undefined} aria-current={i === current ? 'step' : undefined}>
          <span className="draw-step-dot" aria-hidden>{i < current ? '✓' : i + 1}</span>
          <span className="draw-step-text"><strong>{title}</strong><span>{sub}</span></span>
        </li>
      ))}
    </ol>
  );
}

/** Organisers: who wants to join, with accept and decline. */
function RequestsCard({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const reqs = d.organiser?.requests ?? [];
  if (!reqs.length) return null;

  async function decide(id: string, name: string, approve: boolean) {
    setBusy(id);
    try {
      await rpc('group_decide_request', { p_group: d.group.id, p_user: id, p_approve: approve });
      toast(approve ? `${name} is in!` : `Request from ${name} declined`, approve ? 'success' : 'info');
      pageCache.drop('groups_mine');
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card requests-card" aria-labelledby="requests-title">
      <h2 id="requests-title">Asking to join <span className="count">{reqs.length}</span></h2>
      <p className="muted small">They found your group on the company page. Accept to add them; they’ll get an update either way.</p>
      <ul className="members">
        {reqs.map((r) => (
          <li key={r.id}>
            <PersonAvatar p={r} size="sm" />
            <span className="member-name">
              {r.display_name}
              <span className="member-tags"><span className="mini">
                {[r.department, r.country, `asked ${relativeTime(r.requested_at)}`].filter(Boolean).join(' · ')}
              </span></span>
            </span>
            <span className="request-actions">
              <Button small loading={busy === r.id} onClick={() => decide(r.id, r.display_name, true)}>Accept</Button>
              <Button small variant="ghost" disabled={busy === r.id} onClick={() => decide(r.id, r.display_name, false)}>Decline</Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Organisers, before the draw: a checklist, then draw now or pick a date. */
function DrawPlanner({ d, participants, reload }: { d: GroupDetail; participants: number; reload: () => Promise<void> }) {
  const toast = useToast();
  const g = d.group;
  const [confirm, setConfirm] = useState(false);
  const [exOpen, setExOpen] = useState(false);
  const [date, setDate] = useState(g.draw_date ?? '');
  const [saving, setSaving] = useState(false);
  const enough = participants >= 3;
  const wish = d.readiness?.with_wishlist ?? 0;
  const exclusions = d.organiser?.exclusions.length ?? 0;
  const latest = g.exchange_date;
  const earliest = g.signup_deadline && g.signup_deadline > todayIso() ? g.signup_deadline : todayIso();

  async function saveDate(value: string | null) {
    setSaving(true);
    try {
      await rpc('group_set_draw_date', { p_group: g.id, p_draw_date: value });
      toast(value ? `Names will be drawn automatically on ${formatDate(value)}` : 'Automatic draw turned off', 'success');
      if (!value) setDate('');
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card card-hero-stage planner" aria-labelledby="planner-title">
      <div className="stage-head">
        <span className="stage-icon" aria-hidden>🎲</span>
        <div>
          <h2 id="planner-title">{enough ? 'Ready when you are' : `Invite ${3 - participants} more ${3 - participants === 1 ? 'person' : 'people'} to draw names`}</h2>
          <p className="muted">You decide when names are drawn: now, or automatically on a date. After the draw nobody new can join.</p>
        </div>
      </div>

      <ul className="readiness">
        <li className={enough ? 'ok' : 'todo'}>
          <span aria-hidden>{enough ? '✓' : '○'}</span>
          <span><strong>{participants} taking part</strong> · a draw needs at least 3</span>
        </li>
        <li className={participants > 0 && wish >= participants ? 'ok' : 'todo'}>
          <span aria-hidden>{participants > 0 && wish >= participants ? '✓' : '○'}</span>
          <span><strong>{wish} of {participants} added a wishlist</strong> · optional, but it helps their Santa</span>
        </li>
        <li className={exclusions ? 'ok' : 'todo'}>
          <span aria-hidden>{exclusions ? '✓' : '○'}</span>
          <span>
            <strong>{exclusions ? `${exclusions} exclusion${exclusions === 1 ? '' : 's'}` : 'No exclusions'}</strong> · optional, e.g. couples{' '}
            <button className="link" onClick={() => setExOpen(true)}>{exclusions ? 'Edit' : 'Add'}</button>
          </span>
        </li>
      </ul>

      <div className="planner-actions">
        <div className="planner-now">
          <Button variant="gold" className="btn-lg" disabled={!enough} onClick={() => setConfirm(true)}>Draw names now</Button>
        </div>
        <div className="planner-or" aria-hidden>or</div>
        <div className="planner-date">
          <label htmlFor="draw-date" className="field-label">Draw automatically on</label>
          <div className="row">
            <input id="draw-date" type="date" min={earliest} max={latest} value={date} onChange={(e) => setDate(e.target.value)} />
            <Button small variant="secondary" loading={saving} disabled={!date || date === g.draw_date} onClick={() => saveDate(date)}>Save</Button>
          </div>
          {g.draw_date ? (
            <p className="fine">Set for {formatDate(g.draw_date)}. <button className="link" disabled={saving} onClick={() => saveDate(null)}>Turn off</button></p>
          ) : <p className="fine">Everyone gets an update when it happens.</p>}
        </div>
      </div>

      <DrawDialog open={confirm} onClose={() => setConfirm(false)} d={d} participants={participants} reload={reload} />
      <ExclusionsDialog open={exOpen} onClose={() => setExOpen(false)} d={d} reload={reload} />
    </section>
  );
}

/** Members, before the draw: what happens next and who decides. */
function WhatNext({ d, participants }: { d: GroupDetail; participants: number }) {
  const g = d.group;
  const organisers = d.members.filter((m) => m.role === 'organiser').map((m) => m.display_name.split(' ')[0]);
  const who = organisers.length ? organisers.join(' & ') : 'The organiser';
  return (
    <section className="card card-hero-stage" aria-labelledby="next-title">
      <div className="stage-head">
        <span className="stage-icon" aria-hidden>⏳</span>
        <div>
          <h2 id="next-title">{g.draw_date ? `Names are drawn on ${formatDate(g.draw_date)}` : 'Waiting for the draw'}</h2>
          <p className="muted">
            {g.draw_date
              ? `It happens automatically. ${participants} ${participants === 1 ? 'person is' : 'people are'} taking part so far.`
              : `${who} will draw names once everyone’s in. ${participants} ${participants === 1 ? 'person is' : 'people are'} taking part so far.`}
          </p>
        </div>
      </div>
      <ol className="next-list">
        <li><strong>Add your wishlist</strong> so your Secret Santa knows what you’d love. <Link to="/profile">Update wishlist</Link></li>
        <li><strong>Wait for the draw.</strong> You’ll get an update here and in <Link to="/notifications">Updates</Link>.</li>
        <li><strong>Unwrap your match</strong> and see their wishlist. Only you can see who you got.</li>
      </ol>
      {!d.me.participating ? <Notice kind="info">You’re not in the draw for this group.</Notice> : null}
    </section>
  );
}

function InviteCard({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const g = d.group;
  return (
    <section className="card">
      <h2>Invite people</h2>
      <p className="muted small">
        Share the link with your team.{g.open_to_all ? ' Anyone can also join from the company page.' : ' Others can ask to join from the company page.'}
      </p>
      <InvitePanel groupId={g.id} groupName={g.name} token={g.invite_token} onInvited={reload} />
    </section>
  );
}

function RedrawCard({ d, participants, reload }: { d: GroupDetail; participants: number; reload: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="card card-hero-stage">
      <div className="stage-head">
        <span className="stage-icon" aria-hidden>🔁</span>
        <div>
          <h2>Re-run the draw</h2>
          <p className="muted">Someone left after the draw. Everyone gets a new match and gift progress starts again.</p>
        </div>
      </div>
      <Button variant="gold" disabled={participants < 3} onClick={() => setConfirm(true)}>Re-run the draw</Button>
      {participants < 3 ? <p className="fine">You need at least 3 people taking part (now {participants}).</p> : null}
      <DrawDialog open={confirm} onClose={() => setConfirm(false)} d={d} participants={participants} reload={reload} />
    </section>
  );
}

function DrawDialog({ open, onClose, d, participants, reload }: { open: boolean; onClose: () => void; d: GroupDetail; participants: number; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const redo = d.group.needs_redraw;
  const pending = d.organiser?.requests.length ?? 0;

  async function draw() {
    setBusy(true);
    try {
      await rpc('group_draw', { p_group: d.group.id });
      toast(redo ? 'Draw re-run. Everyone has been told.' : 'Names drawn! Everyone has been told.', 'success');
      onClose();
      pageCache.drop('groups_mine');
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={redo ? 'Re-run the draw?' : `Draw names for ${participants} people?`}>
      <ul className="checklist small">
        <li>Everyone is matched at random and privately. Not even you can see who has whom.</li>
        <li>{redo ? 'Everyone gets a new match, and gift progress starts again.' : 'The group then closes: nobody new can join, and nobody can leave without a re-draw.'}</li>
        {pending ? <li>{pending} pending {pending === 1 ? 'request' : 'requests'} to join will be closed.</li> : null}
      </ul>
      <div className="row">
        <Button variant="gold" loading={busy} onClick={draw}>{redo ? 'Re-run the draw' : 'Draw names'}</Button>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Not yet</Button>
      </div>
    </Dialog>
  );
}

function DrawnStage({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const a = d.assignment;
  const g = d.group;
  // Stays true after unwrapping until the person taps through, so the
  // reveal moment is not cut short by the refreshed data.
  const [revealing, setRevealing] = useState(Boolean(a && !a.revealed));

  async function mark(what: 'purchased' | 'given' | 'received', value: boolean) {
    setBusy(what);
    try {
      const res = await rpc<{ completed: boolean }>('gift_mark', { p_group: g.id, p_what: what, p_value: value });
      if (res.completed) toast('Everyone has their gift. Time for the big reveal!', 'success');
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {a ? (
        <section className="card card-hero-stage assignment">
          {revealing ? (
            <>
              <h2 className="center">The names are drawn!</h2>
              <p className="muted center">Find somewhere private, then unwrap your match.</p>
              <Reveal
                name={a.receiver.display_name}
                emoji={a.receiver.avatar_emoji}
                bg={a.receiver.avatar_bg}
                sticker={a.receiver.avatar_sticker}
                onRevealed={() => rpc('gift_mark', { p_group: g.id, p_what: 'revealed', p_value: true }).catch(() => undefined)}
                onContinue={() => { setRevealing(false); reload(); }}
              />
            </>
          ) : (
            <>
              <div className="assignment-head">
                <PersonAvatar p={a.receiver} size="lg" />
                <div>
                  <p className="eyebrow">You’re gifting</p>
                  <h2 className="assignment-name">{a.receiver.display_name}</h2>
                  {a.receiver.department || a.receiver.country ? (
                    <p className="muted">{[a.receiver.department, a.receiver.country].filter(Boolean).join(' · ')}</p>
                  ) : null}
                </div>
              </div>
              <WishlistView p={a.receiver.preferences} name={a.receiver.display_name} />
              <div className="budget-line">
                <span>🎯 Budget <strong>{budget(g.budget_min, g.budget_max, g.currency)}</strong></span>
                <span>📅 Exchange <strong>{formatDate(g.exchange_date)}</strong> ({countdown(g.exchange_date)})</span>
              </div>
              <div className="gift-steps" role="group" aria-label="Your gift">
                <GiftStep done={a.purchased} label="I’ve got the gift" busy={busy === 'purchased'} onToggle={() => mark('purchased', !a.purchased)} />
                <GiftStep done={a.given} label="I’ve handed it over" busy={busy === 'given'} onToggle={() => mark('given', !a.given)} />
                <GiftStep done={a.received} label={`${a.receiver.display_name.split(' ')[0]} got it`} readOnly />
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="card">
          <h2>The names are drawn</h2>
          <p className="muted">You’re organising without taking part, so you don’t have a match. You can follow progress below.</p>
        </section>
      )}

      {d.my_gift ? (
        <section className={`card received-card${d.my_gift.received ? ' is-done' : ''}`}>
          <span className="received-icon" aria-hidden>{d.my_gift.received ? '🎉' : '🎁'}</span>
          <div>
            <h2>{d.my_gift.received ? 'You got your gift!' : 'Has your gift arrived?'}</h2>
            <p className="muted">
              {d.my_gift.received
                ? 'Thanks for letting your Secret Santa know.'
                : g.reveal_mode === 'at_close'
                  ? 'Let your Secret Santa know it reached you. They won’t be revealed until the group is complete.'
                  : 'Let your Secret Santa know it reached you.'}
            </p>
          </div>
          <Button variant={d.my_gift.received ? 'ghost' : 'primary'} small loading={busy === 'received'} onClick={() => mark('received', !d.my_gift!.received)}>
            {d.my_gift.received ? 'Undo' : 'I received my gift'}
          </Button>
        </section>
      ) : null}

      {d.reveal && !revealing ? (
        <section className="card everyone-matches">
          <p className="eyebrow center">Now you know yours</p>
          <h2 className="center">Who’s gifting whom</h2>
          <PairingsList reveal={d.reveal} />
        </section>
      ) : a && !revealing && g.reveal_mode === 'at_close' ? (
        <p className="muted center small-print">🤫 Everyone’s matches stay secret until the exchange closes.</p>
      ) : !a && g.reveal_mode === 'after_unwrap' ? (
        <p className="muted center small-print">Participants see everyone’s matches once they unwrap their own. You’ll see the list when the exchange closes.</p>
      ) : null}
    </>
  );
}

function GiftStep({ done, label, onToggle, busy, readOnly }: { done: boolean; label: string; onToggle?: () => void; busy?: boolean; readOnly?: boolean }) {
  return (
    <button className={`gift-step${done ? ' done' : ''}${readOnly ? ' readonly' : ''}`} onClick={onToggle} disabled={readOnly || busy} aria-pressed={done}>
      <span className="gift-step-check" aria-hidden>{busy ? <span className="spinner" /> : done ? '✓' : ''}</span>
      <span>{label}</span>
    </button>
  );
}

function WishlistView({ p, name }: { p: NonNullable<GroupDetail['assignment']>['receiver']['preferences']; name: string }) {
  const first = name.split(' ')[0];
  const rows: [string, string][] = [
    ['Wishlist', p.wishlist], [`${first} loves`, p.likes], ['Not for them', p.dislikes],
    ['Please avoid', p.avoid], [`A note from ${first}`, p.note],
    [p.remote ? 'Works remotely: send it to' : 'Find them at', p.delivery],
  ];
  const filled = rows.filter(([, v]) => v.trim());
  if (filled.length === 0) {
    return <Notice kind="info">{first} hasn’t added a wishlist yet. Something thoughtful within budget is always welcome.</Notice>;
  }
  return (
    <dl className="wishlist">
      {filled.map(([k, v]) => (
        <div key={k} className={k === 'Please avoid' ? 'wish-avoid' : undefined}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
      {p.remote && !p.delivery.trim() ? <div><dt>Delivery</dt><dd>Works remotely. Ask the organiser how to get the gift to them.</dd></div> : null}
    </dl>
  );
}

function PairingsList({ reveal }: { reveal: NonNullable<GroupDetail['reveal']> }) {
  return (
    <>
      <ol className="reveal-list">
        {reveal.map((r, i) => (
          <li key={i} style={{ animationDelay: `${i * 90}ms` }}>
            <span className="reveal-person"><Avatar name={r.giver} emoji={r.giver_emoji} bg={r.giver_bg} sticker={r.giver_sticker} size="sm" /> {r.giver}</span>
            <span className="reveal-arrow" aria-label="gifts">→</span>
            <span className="reveal-person"><Avatar name={r.receiver} emoji={r.receiver_emoji} bg={r.receiver_bg} sticker={r.receiver_sticker} size="sm" /> {r.receiver}</span>
          </li>
        ))}
      </ol>
      <p className="muted center">Only members of this group can see this list.</p>
    </>
  );
}

function CompletedStage({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const fired = useRef(false);
  const toast = useToast();
  const [rating, setRating] = useState<number | null>(d.my_feedback ?? null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const key = `ss.celebrated.${d.group.id}`;
    if (!fired.current && !localStorage.getItem(key)) {
      fired.current = true;
      localStorage.setItem(key, '1');
      celebrate();
    }
  }, [d.group.id]);

  async function rate(n: number) {
    setRating(n);
    try {
      await rpc('feedback_submit', { p_group: d.group.id, p_rating: n });
      toast('Thanks for the feedback!', 'success');
      reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }

  return (
    <>
      <section className="card card-hero-stage completed">
        <p className="eyebrow center">The big reveal</p>
        <h2 className="center display-sm">Who gifted whom</h2>
        <PairingsList reveal={d.reveal ?? []} />
      </section>

      {d.my_feedback == null && !dismissed ? (
        <section className="card pulse">
          <h2>How was your Secret Santa?</h2>
          <div className="stars" role="radiogroup" aria-label="Rating from 1 to 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} out of 5`} className={`star${rating != null && n <= rating ? ' on' : ''}`} onClick={() => rate(n)}>
                ★
              </button>
            ))}
          </div>
          <button className="link" onClick={() => { setDismissed(true); track('pulse_dismissed'); }}>Not now</button>
        </section>
      ) : d.my_feedback != null ? (
        <p className="muted center">You rated this {d.my_feedback}/5. Thank you!</p>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Side cards
// ---------------------------------------------------------------------------

function MembersCard({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const isOrganiser = d.me.role === 'organiser';
  const open = d.group.status === 'open';

  async function act(fnName: string, args: Record<string, unknown>, msg: string) {
    try {
      await rpc(fnName, { p_group: d.group.id, ...args });
      toast(msg, 'success');
      reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }

  return (
    <section className="card">
      <h2>People <span className="count">{d.members.length}</span></h2>
      <ul className="members">
        {d.members.map((m) => (
          <li key={m.id}>
            <PersonAvatar p={m} size="sm" />
            <span className="member-name">
              {m.display_name}{m.is_me ? ' (you)' : ''}
              <span className="member-tags">
                {m.role === 'organiser' ? <span className="mini">organiser</span> : null}
                {m.country ? <span className="mini">{m.country}</span> : null}
                {!m.participating ? <span className="mini">not in draw</span> : null}
              </span>
            </span>
            {isOrganiser && !m.is_me ? (
              <MemberMenu
                m={m}
                open={open}
                onPromote={() => act('group_set_role', { p_user: m.id, p_role: m.role === 'organiser' ? 'member' : 'organiser' }, m.role === 'organiser' ? `${m.display_name} is now a member` : `${m.display_name} is now a co-organiser`)}
                onRemove={() => window.confirm(`Remove ${m.display_name} from the group?`) && act('group_remove_member', { p_user: m.id }, `${m.display_name} removed`)}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MemberMenu({ m, open, onPromote, onRemove }: { m: Member; open: boolean; onPromote: () => void; onRemove: () => void }) {
  return (
    <details className="member-menu">
      <summary aria-label={`Options for ${m.display_name}`}>⋯</summary>
      <div className="member-menu-list">
        <button onClick={onPromote}>{m.role === 'organiser' ? 'Remove organiser role' : 'Make co-organiser'}</button>
        {open ? <button className="danger" onClick={onRemove}>Remove from group</button> : null}
      </div>
    </details>
  );
}

function OrganiserCard({ d, reload }: { d: GroupDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const g = d.group;
  const [busy, setBusy] = useState<string | null>(null);
  const canClose = g.status === 'drawn' && daysUntil(g.exchange_date) <= 0;

  async function act(key: string, fnName: string, args: Record<string, unknown>, ok?: (r: any) => string) { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(key);
    try {
      const r = await rpc(fnName, { p_group: g.id, ...args });
      if (ok) toast(ok(r), 'success');
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card organiser">
      <h2>Organiser tools</h2>
      {g.status === 'open' ? (
        <>
          <label className="check small">
            <input type="checkbox" checked={d.me.participating} disabled={busy === 'participate'} onChange={(e) => act('participate', 'group_set_participating', { p_participating: e.target.checked })} />
            <span>I’m taking part in the draw</span>
          </label>
          <div className="org-links">
            <Link to={`/g/${g.id}/edit`}>Edit details</Link>
            <button className="link" onClick={() => act('link', 'group_set_invite_link', { p_enabled: true, p_regenerate: true }, () => 'New invite link created. The old one no longer works.')}>New invite link</button>
            {g.invite_token ? (
              <button className="link" onClick={() => act('link', 'group_set_invite_link', { p_enabled: false, p_regenerate: false }, () => 'Invite link turned off')}>Turn off link</button>
            ) : null}
            {d.organiser && d.organiser.invites_pending > 0 ? (
              <button className="link" onClick={() => act('revoke', 'invites_revoke_all', {}, (r) => `${r.revoked} pending email invite(s) cancelled`)}>
                Cancel {d.organiser.invites_pending} pending email invite{d.organiser.invites_pending === 1 ? '' : 's'}
              </button>
            ) : null}
          </div>
          {d.organiser ? (
            <p className="fine">Email invites: {d.organiser.invites_accepted} accepted · {d.organiser.invites_pending} pending</p>
          ) : null}
        </>
      ) : null}

      {g.status === 'drawn' && !g.needs_redraw ? (
        <div className="org-block">
          <Button block variant="secondary" small onClick={() => act('nudge', 'group_nudge', {}, (r) => (r.nudged ? `Reminder sent to ${r.nudged} ${r.nudged === 1 ? 'person' : 'people'}` : 'Everyone has given their gift already!'))} loading={busy === 'nudge'}>
            ⏰ Nudge people who haven’t given yet
          </Button>
          <p className="fine">Sends an in-app reminder. You won’t see who gets it. Once a day.</p>
          {canClose ? (
            <>
              <Button block variant="secondary" small onClick={() => window.confirm('Close the group and show everyone the full reveal?') && act('close', 'group_complete', {}, () => 'Group complete!')} loading={busy === 'close'}>
                🎉 Close the group and reveal
              </Button>
              <p className="fine">Groups close automatically a week after the exchange date.</p>
            </>
          ) : null}
        </div>
      ) : null}

      <button className="link danger small" onClick={() => window.confirm('Cancel this group for everyone? This cannot be undone.') && act('cancel', 'group_cancel', {}, () => 'Group cancelled')}>
        Cancel group
      </button>
    </section>
  );
}

function ExclusionsDialog({ open, onClose, d, reload }: { open: boolean; onClose: () => void; d: GroupDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const people = d.members.filter((m) => m.participating);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [both, setBoth] = useState(true);
  const [busy, setBusy] = useState(false);
  const name = (id: string) => d.members.find((m) => m.id === id)?.display_name ?? 'Someone';
  const list = d.organiser?.exclusions ?? [];

  async function set(giver: string, receiver: string, excluded: boolean, bothWays: boolean) {
    setBusy(true);
    try {
      await rpc('exclusion_set', { p_group: d.group.id, p_giver: giver, p_receiver: receiver, p_both_ways: bothWays, p_excluded: excluded });
      await reload();
      if (excluded) { setA(''); setB(''); }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Exclusions">
      <p className="muted">These people will never be drawn to gift each other.</p>
      {list.length ? (
        <ul className="exclusions">
          {list.map((x) => (
            <li key={`${x.giver_id}-${x.receiver_id}`}>
              <span>{name(x.giver_id)} <span aria-label="won't gift">↛</span> {name(x.receiver_id)}</span>
              <button className="link small" disabled={busy} onClick={() => set(x.giver_id, x.receiver_id, false, false)}>Remove</button>
            </li>
          ))}
        </ul>
      ) : <p className="fine">No exclusions yet.</p>}
      <div className="form-row">
        <label className="field"><span>Person</span>
          <select value={a} onChange={(e) => setA(e.target.value)}>
            <option value="">Choose…</option>
            {people.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
          </select>
        </label>
        <label className="field"><span>shouldn’t gift</span>
          <select value={b} onChange={(e) => setB(e.target.value)}>
            <option value="">Choose…</option>
            {people.filter((m) => m.id !== a).map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
          </select>
        </label>
      </div>
      <label className="check small">
        <input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} />
        <span>Both ways (e.g. couples)</span>
      </label>
      <div className="row">
        <Button small disabled={!a || !b} loading={busy} onClick={() => set(a, b, true, both)}>Add exclusion</Button>
        <Button small variant="ghost" onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}

function LeaveCard({ d }: { d: GroupDetail }) {
  const toast = useToast();
  const soleOrganiser = d.me.role === 'organiser' && d.members.filter((m) => m.role === 'organiser').length === 1;
  const alone = d.members.length === 1;
  async function leave() {
    const msg = alone
      ? 'You’re the only member, so leaving will cancel the group. Continue?'
      : soleOrganiser
        ? 'You’re the only organiser. The longest-standing member will take over. Leave the group?'
        : 'Leave this group?';
    if (!window.confirm(msg)) return;
    try {
      await rpc('group_leave', { p_group: d.group.id });
      toast('You left the group', 'success');
      pageCache.drop('groups_mine');
      navigate('/groups');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }
  return (
    <p className="leave">
      <button className="link danger small" onClick={leave}>Leave group</button>
      <span className="fine"> · possible until names are drawn{d.group.draw_date ? ` on ${formatDate(d.group.draw_date)}` : ''}</span>
    </p>
  );
}


