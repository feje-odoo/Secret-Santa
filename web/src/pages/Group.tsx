import { useCallback, useEffect, useRef, useState } from 'react';
import { groupDo, type GroupDetail, type Member } from '../api';
import { useAuth } from '../auth';
import { track } from '../analytics';
import { celebrate } from '../components/confetti';
import { InvitePanel, inviteUrl } from '../components/InvitePanel';
import { Reveal } from '../components/Reveal';
import { GroupSkeleton } from '../components/Skeleton';
import { pages } from '../loaders';
import { pageCache } from '../cache';
import { budget, countdown, daysUntil, formatDate, relativeTime, todayIso } from '../format';
import { Link, navigate } from '../router';
import { GiftFeed, GiftNotesCard, GuessCard, GuessResults, MessagesCard, ThanksReceived, WishLinks, WishesCard } from './GroupFun';
import {
  Avatar, Button, Dialog, LoadError, Notice, PersonAvatar, Ribbon, StatusPill, errorText, useLoad, useToast, Emoji } from '../ui';

/**
 * Run a group action. One round trip: the server answers with the group as
 * it now looks. `optimistic` shows the expected result straight away and is
 * rolled back if the action fails.
 */
export type Run = <R = any>(action: string, args?: Record<string, unknown>, optimistic?: (d: GroupDetail) => GroupDetail) => Promise<R>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function GroupPage({ id }: { id: string }) {
  const page = pages.group(id);
  const { data, error, loading, reload, setData } = useLoad(page.load, [id], page.key);
  const latest = useRef(data);
  latest.current = data;
  const run = useCallback<Run>(async (action, args = {}, optimistic) => {
    const before = latest.current;
    const show = (d: GroupDetail) => {
      latest.current = d;
      setData(d);
    };
    if (optimistic && before) show(optimistic(before));
    try {
      const { result, view } = await groupDo(action, { p_group: id, ...args });
      if (view) show(view);
      return result;
    } catch (e) {
      if (optimistic && before) show(before);
      throw e;
    }
  }, [id, setData]);

  if (loading && !data) return <GroupSkeleton />;
  if (error && !data) {
    return (
      <div className="narrow">
        <LoadError error={error} retry={reload} />
        <Link to="/groups">Back to my groups</Link>
      </div>
    );
  }
  if (!data) return null;
  return <GroupView d={data} reload={reload} run={run} />;
}

function GroupView({ d, reload, run }: { d: GroupDetail; reload: () => Promise<void>; run: Run }) {
  const { me } = useAuth();
  const g = d.group;
  const isOrganiser = d.me.role === 'organiser';
  const participants = d.members.filter((m) => m.participating).length;
  // Taking new people: before the draw, or while a re-draw is pending.
  const taking = g.status === 'open' || (g.status === 'drawn' && g.needs_redraw);
  const hasWishlist = me?.has_wishlist ?? d.me.has_wishlist ?? true;
  const wishNudge = !hasWishlist && d.me.participating && (g.status === 'open' || g.status === 'drawn');

  return (
    <div className="page group-page">
      <header className="group-hero">
        <span className="group-hero-emoji" aria-hidden><Emoji e={g.emoji} /></span>
        <div className="group-hero-text">
          <p className="eyebrow">
            <Link to="/groups">My groups</Link> <span aria-hidden>/</span> {g.department ?? 'Secret Santa'}
          </p>
          <h1>{g.name}</h1>
          <div className="group-hero-meta">
            <StatusPill status={g.status} needsRedraw={g.needs_redraw} exchangeDate={g.exchange_date} />
            {isOrganiser ? <span className="pill pill-ghost">You organise this</span> : null}
            {g.private ? <span className="pill pill-ghost" title="Hidden from the Company page. People join by invite."><Emoji e="🔒" /> Private</span> : null}
            {g.country ? <span className="pill pill-ghost"><Emoji e="📍" /> {g.country}</span> : null}
          </div>
          {g.description ? <p className="lede">{g.description}</p> : null}
        </div>
        {taking && g.invite_token ? <ShareButton name={g.name} token={g.invite_token} /> : null}
      </header>

      <dl className="facts facts-strip">
        <div><dt>Exchange</dt><dd>{formatDate(g.exchange_date)}<span className="facts-rel">{countdown(g.exchange_date)}</span></dd></div>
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
          Someone left after the draw, so the pairings need to be redone. New people can join until then.{' '}
          {isOrganiser ? 'Re-run the draw below when you’re ready.' : 'Your organiser has been asked to re-run it.'}
        </Notice>
      ) : null}
      {wishNudge ? <WishlistNudge drawn={g.status === 'drawn'} /> : null}

      <div className="group-layout">
        <div className="group-main">
          {isOrganiser && taking ? <RequestsCard d={d} run={run} /> : null}
          {g.status === 'open' && isOrganiser ? <DrawPlanner d={d} participants={participants} run={run} /> : null}
          {g.status === 'open' && !isOrganiser ? <WhatNext d={d} participants={participants} /> : null}
          <WishesCard d={d} run={run} />
          {g.needs_redraw && isOrganiser ? <RedrawCard d={d} participants={participants} run={run} /> : null}
          {taking ? <InviteCard d={d} reload={reload} /> : null}
          {g.status === 'drawn' && !g.needs_redraw ? <DrawnStage d={d} run={run} /> : null}
          {g.status === 'drawn' || g.status === 'completed' ? <MessagesCard d={d} /> : null}
          {g.status === 'completed' ? <CompletedStage d={d} run={run} /> : null}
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
          <MembersCard d={d} run={run} />
          {isOrganiser ? <OrganiserCard d={d} run={run} /> : null}
          {g.status === 'open' || g.status === 'drawn' ? <LeaveCard d={d} run={run} /> : null}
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
  const steps: [string, string, string][] = [
    ['Gather people', g.status === 'open' ? `${d.readiness?.participants ?? d.members.length} taking part` : 'Done', '👋'],
    ['Draw names', g.status === 'open' ? (g.draw_date ? formatDate(g.draw_date) : 'Organiser decides') : 'Done', '🎲'],
    ['Unwrap & shop', g.status === 'drawn' && !exchangeDay ? `${d.progress.given} of ${d.progress.participants} given` : current > 2 ? 'Done' : 'After the draw', '🛍️'],
    ['Swap & reveal', g.status === 'completed' ? 'Done' : formatDate(g.exchange_date), '🎁'],
  ];
  const now = steps[Math.min(current, 3)];
  return (
    <section className="stepper" aria-label="How this group works">
      <ol>
        {steps.map(([title, sub, icon], i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'todo';
          return (
            <li key={title} className={`step step-${state}`} aria-current={i === current ? 'step' : undefined}>
              <span className="step-node" aria-hidden>
                {state === 'done' ? <CheckIcon /> : <Emoji e={icon} />}
              </span>
              <span className="step-text">
                <strong>{title}</strong>
                <span className="step-sub">{state === 'done' ? 'Done' : sub}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="stepper-now" aria-hidden>
        {current > 3
          ? <>All done. <strong>Merry Christmas!</strong></>
          : <><span className="stepper-count">Step {current + 1} of 4</span> <strong>{now[0]}</strong> · {now[1]}</>}
      </p>
    </section>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function RequestsCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const reqs = d.organiser?.requests ?? [];
  if (!reqs.length) return null;

  async function decide(id: string, name: string, approve: boolean) {
    setBusy(id);
    try {
      await run('group_decide_request', { p_user: id, p_approve: approve }, (g) => ({
        ...g, organiser: g.organiser && { ...g.organiser, requests: g.organiser.requests.filter((r) => r.id !== id) },
      }));
      toast(approve ? `${name} is in!` : `Request from ${name} declined`, approve ? 'success' : 'info');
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
function DrawPlanner({ d, participants, run }: { d: GroupDetail; participants: number; run: Run }) {
  const toast = useToast();
  const g = d.group;
  const [confirm, setConfirm] = useState(false);
  const [exOpen, setExOpen] = useState(false);
  const [date, setDate] = useState(g.draw_date ?? '');
  const [saving, setSaving] = useState(false);
  const enough = participants >= 3;
  const wish = d.readiness?.with_wishlist ?? 0;
  const latest = g.exchange_date;
  const earliest = g.signup_deadline && g.signup_deadline > todayIso() ? g.signup_deadline : todayIso();

  async function saveDate(value: string | null) {
    setSaving(true);
    try {
      if (!value) setDate('');
      await run('group_set_draw_date', { p_draw_date: value }, (x) => ({ ...x, group: { ...x.group, draw_date: value } }));
      toast(value ? `Names will be drawn automatically on ${formatDate(value)}` : 'Automatic draw turned off', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card card-hero-stage planner" aria-labelledby="planner-title">
      <div className="stage-head">
        <span className="stage-icon" aria-hidden><Emoji e="🎲" /></span>
        <div>
          <h2 id="planner-title">{enough ? 'Ready when you are' : `Invite ${3 - participants} more ${3 - participants === 1 ? 'person' : 'people'} to draw names`}</h2>
          <p className="muted">Check the list below, then draw names now or pick a date for it to happen automatically. After the draw nobody new can join unless someone leaves.</p>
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
      </ul>

      <ExclusionsBox d={d} onOpen={() => setExOpen(true)} />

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

      <DrawDialog open={confirm} onClose={() => setConfirm(false)} d={d} participants={participants} run={run} />
      <ExclusionsDialog open={exOpen} onClose={() => setExOpen(false)} d={d} run={run} />
    </section>
  );
}

/** Before the draw: who must not draw whom, shown up front so it is not missed. */
function ExclusionsBox({ d, onOpen }: { d: GroupDetail; onOpen: () => void }) {
  const list = d.organiser?.exclusions ?? [];
  const name = (id: string) => d.members.find((m) => m.id === id)?.display_name.split(' ')[0] ?? 'Someone';
  // Show each two-way pair once.
  const shown = list.filter((x) => !(list.some((y) => y.giver_id === x.receiver_id && y.receiver_id === x.giver_id) && x.giver_id > x.receiver_id));
  return (
    <div className="exclusions-box">
      <div className="exclusions-box-head">
        <span className="exclusions-icon" aria-hidden><Emoji e="🚫" /></span>
        <div>
          <h3>Exclusions</h3>
          <p className="muted small">
            {list.length
              ? 'These people will never be drawn to gift each other.'
              : 'Couples, people who share a desk, last year’s pairs: stop anyone drawing someone they shouldn’t. Set this before the draw.'}
          </p>
        </div>
        <Button variant="secondary" onClick={onOpen}>{list.length ? 'Edit exclusions' : 'Set exclusions'}</Button>
      </div>
      {shown.length ? (
        <ul className="exclusion-chips">
          {shown.map((x) => {
            const both = list.some((y) => y.giver_id === x.receiver_id && y.receiver_id === x.giver_id);
            return (
              <li key={`${x.giver_id}-${x.receiver_id}`}>
                {name(x.giver_id)} <span aria-label={both ? 'and' : 'won’t gift'}>{both ? '⇎' : '↛'}</span> {name(x.receiver_id)}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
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
        <span className="stage-icon" aria-hidden><Emoji e="⏳" /></span>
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
  const isOrganiser = d.me.role === 'organiser';
  return (
    <section className="card" id="invite">
      <h2>{g.needs_redraw ? 'Fill the gap' : 'Invite people'}</h2>
      <p className="muted small">
        {g.needs_redraw ? 'Someone left after the draw. Anyone who joins before the re-draw is included in it. ' : ''}
        Anyone in the group can share the link.
        {g.private
          ? ' This group is private: it isn’t on the Company page, so the link is the only way in.'
          : g.open_to_all ? ' People can also join from the Company page.' : ' Others can ask to join from the Company page.'}
      </p>
      <InvitePanel groupId={g.id} groupName={g.name} token={g.invite_token} onInvited={reload} canEmail={isOrganiser} />
    </section>
  );
}

function RedrawCard({ d, participants, run }: { d: GroupDetail; participants: number; run: Run }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="card card-hero-stage">
      <div className="stage-head">
        <span className="stage-icon" aria-hidden><Emoji e="🔁" /></span>
        <div>
          <h2>Re-run the draw</h2>
          <p className="muted">Someone left after the draw. New people can join until you re-draw: share the invite link below if anyone wants to fill the gap. Then everyone gets a new match and gift progress starts again.</p>
        </div>
      </div>
      <Button variant="gold" disabled={participants < 3} onClick={() => setConfirm(true)}>Re-run the draw</Button>
      {participants < 3 ? <p className="fine">You need at least 3 people taking part (now {participants}).</p> : null}
      <DrawDialog open={confirm} onClose={() => setConfirm(false)} d={d} participants={participants} run={run} />
    </section>
  );
}

function DrawDialog({ open, onClose, d, participants, run }: { open: boolean; onClose: () => void; d: GroupDetail; participants: number; run: Run }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const redo = d.group.needs_redraw;
  const pending = d.organiser?.requests.length ?? 0;

  async function draw() {
    setBusy(true);
    try {
      await run('group_draw');
      toast(redo ? 'Draw re-run. Everyone has been told.' : 'Names drawn! Everyone has been told.', 'success');
      onClose();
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
        <li>{redo ? 'Everyone gets a new match, and gift progress starts again. The group closes to new people again.' : 'The group then closes to new people. If someone leaves later, it reopens until you re-draw.'}</li>
        {!redo && d.organiser && d.organiser.exclusions.length === 0 ? <li>No exclusions are set. Couples or close teammates could draw each other.</li> : null}
        {pending ? <li>{pending} pending {pending === 1 ? 'request' : 'requests'} to join will be closed.</li> : null}
      </ul>
      <div className="row">
        <Button variant="gold" loading={busy} onClick={draw}>{redo ? 'Re-run the draw' : 'Draw names'}</Button>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Not yet</Button>
      </div>
    </Dialog>
  );
}

function DrawnStage({ d, run }: { d: GroupDetail; run: Run }) {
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
      const res = await run<{ completed: boolean }>('gift_mark', { p_what: what, p_value: value }, (x) =>
        what === 'received'
          ? { ...x, my_gift: { ...x.my_gift, received: value } }
          : x.assignment ? { ...x, assignment: { ...x.assignment, [what]: value } } : x);
      if (res.completed) toast('Everyone has their gift. Time for the big reveal!', 'success');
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
                onRevealed={() => run('gift_mark', { p_what: 'revealed', p_value: true }).catch(() => undefined)}
                onContinue={() => setRevealing(false)}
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
              <ThanksReceived text={a.thanks} name={a.receiver.display_name} />
              <WishlistView p={a.receiver.preferences} name={a.receiver.display_name} />
              <div className="budget-line">
                <span><Emoji e="🎯" /> Budget <strong>{budget(g.budget_min, g.budget_max, g.currency)}</strong></span>
                <span><Emoji e="📅" /> Exchange <strong>{formatDate(g.exchange_date)}</strong> ({countdown(g.exchange_date)})</span>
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
          <span className="received-icon" aria-hidden><Emoji e={d.my_gift.received ? '🎉' : '🎁'} /></span>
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
      <GiftNotesCard d={d} run={run} />
      <GuessCard d={d} run={run} />

      {d.reveal && !revealing ? (
        <section className="card everyone-matches">
          <p className="eyebrow center">Now you know yours</p>
          <h2 className="center">Who’s gifting whom</h2>
          <PairingsList reveal={d.reveal} />
        </section>
      ) : a && !revealing && g.reveal_mode === 'at_close' ? (
        <p className="muted center small-print"><Emoji e="🤫" /> Everyone’s matches stay secret until the exchange closes.</p>
      ) : !a && g.reveal_mode === 'after_unwrap' ? (
        <p className="muted center small-print">Participants see everyone’s matches once they unwrap their own. You’ll see the list when the exchange closes.</p>
      ) : null}
      {!revealing ? <GuessResults d={d} /> : null}
      <GiftFeed d={d} />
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
  if (filled.length === 0 && !p.links?.length) {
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
      <WishLinks links={p.links} />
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

function CompletedStage({ d, run }: { d: GroupDetail; run: Run }) {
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
      await run('feedback_submit', { p_rating: n }, (x) => ({ ...x, my_feedback: n }));
      toast('Thanks for the feedback!', 'success');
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
      {d.assignment?.thanks ? (
        <section className="card"><ThanksReceived text={d.assignment.thanks} name={d.assignment.receiver.display_name} /></section>
      ) : null}
      <GuessResults d={d} />
      <GiftFeed d={d} />
      <GiftNotesCard d={d} run={run} />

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

function MembersCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const isOrganiser = d.me.role === 'organiser';
  const canRemove = d.group.status === 'open' || d.group.status === 'drawn';
  const [removing, setRemoving] = useState<Member | null>(null);

  async function act(fnName: string, args: Record<string, unknown>, msg: string, optimistic: (x: GroupDetail) => GroupDetail) {
    try {
      await run(fnName, args, optimistic);
      toast(msg, 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }
  const removeIt = (m: Member) =>
    act('group_remove_member', { p_user: m.id }, `${m.display_name} removed`, (x) => ({ ...x, members: x.members.filter((y) => y.id !== m.id) }));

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
                canRemove={canRemove}
                onPromote={() => {
                  const role = m.role === 'organiser' ? 'member' : 'organiser';
                  act('group_set_role', { p_user: m.id, p_role: role },
                    role === 'member' ? `${m.display_name} is now a member` : `${m.display_name} is now a co-organiser`,
                    (x) => ({ ...x, members: x.members.map((y) => (y.id === m.id ? { ...y, role } : y)) }));
                }}
                onRemove={() => setRemoving(m)}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog open={removing != null} onClose={() => setRemoving(null)} title={`Remove ${removing?.display_name ?? ''}?`}>
        <p className="muted">
          {d.group.status === 'drawn' && removing?.participating
            ? 'Names have been drawn, so the draw will need to be re-run. New people can join until you do. They’ll be told they were removed.'
            : 'They can join again with the invite link if it’s still on.'}
        </p>
        <div className="row">
          <Button variant="danger" onClick={() => { const m = removing!; setRemoving(null); removeIt(m); }}>Remove</Button>
          <Button variant="ghost" onClick={() => setRemoving(null)}>Keep</Button>
        </div>
      </Dialog>
    </section>
  );
}

function MemberMenu({ m, canRemove, onPromote, onRemove }: { m: Member; canRemove: boolean; onPromote: () => void; onRemove: () => void }) {
  return (
    <details className="member-menu">
      <summary aria-label={`Options for ${m.display_name}`}>⋯</summary>
      <div className="member-menu-list">
        <button onClick={onPromote}>{m.role === 'organiser' ? 'Remove organiser role' : 'Make co-organiser'}</button>
        {canRemove ? <button className="danger" onClick={onRemove}>Remove from group</button> : null}
      </div>
    </details>
  );
}

function OrganiserCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const g = d.group;
  const [busy, setBusy] = useState<string | null>(null);
  const canClose = g.status === 'drawn' && daysUntil(g.exchange_date) <= 0;
  const taking = g.status === 'open' || (g.status === 'drawn' && g.needs_redraw);

  async function act(key: string, fnName: string, args: Record<string, unknown>, ok?: (r: any) => string, optimistic?: (x: GroupDetail) => GroupDetail) { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(key);
    try {
      const r = await run(fnName, args, optimistic);
      if (ok) toast(ok(r), 'success');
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
        <label className="check small">
          <input
            type="checkbox"
            checked={d.me.participating}
            onChange={(e) => {
              const on = e.target.checked;
              act('participate', 'group_set_participating', { p_participating: on }, undefined, (x) => ({
                ...x,
                me: { ...x.me, participating: on },
                members: x.members.map((m) => (m.is_me ? { ...m, participating: on } : m)),
              }));
            }}
          />
          <span>I’m taking part in the draw</span>
        </label>
      ) : null}
      {taking ? (
        <>
          <div className="org-links">
            <Link to={`/g/${g.id}/edit`}>Edit details</Link>
            <button className="link" disabled={busy === 'link'} onClick={() => act('link', 'group_set_invite_link', { p_enabled: true, p_regenerate: true }, () => 'New invite link created. The old one no longer works.')}>New invite link</button>
            {g.invite_token ? (
              <button className="link" disabled={busy === 'link'} onClick={() => act('link', 'group_set_invite_link', { p_enabled: false, p_regenerate: false }, () => 'Invite link turned off', (x) => ({ ...x, group: { ...x.group, invite_token: null } }))}>Turn off link</button>
            ) : null}
            {d.organiser && d.organiser.invites_pending > 0 ? (
              <button className="link" onClick={() => act('revoke', 'invites_revoke_all', {}, (r) => `${r.revoked} pending email invite(s) cancelled`)}>
                Cancel {d.organiser.invites_pending} pending email invite{d.organiser.invites_pending === 1 ? '' : 's'}
              </button>
            ) : null}
          </div>
          {d.organiser && (d.organiser.invites_accepted > 0 || d.organiser.invites_pending > 0) ? (
            <p className="fine">Email invites: {d.organiser.invites_accepted} accepted · {d.organiser.invites_pending} pending</p>
          ) : null}
        </>
      ) : null}

      {g.status === 'drawn' && !g.needs_redraw ? (
        <div className="org-links">
          <Link to={`/g/${g.id}/edit`}>Edit details</Link>
        </div>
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
                <Emoji e="🎉" /> Close the group and reveal
              </Button>
              <p className="fine">Groups close automatically a week after the exchange date.</p>
            </>
          ) : null}
        </div>
      ) : null}

      <DangerZone d={d} run={run} />
    </section>
  );
}

/** Cancel (the group stays, marked cancelled) or delete (gone for everyone). */
function DangerZone({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const g = d.group;
  const [ask, setAsk] = useState<'cancel' | 'delete' | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const canCancel = g.status === 'open' || g.status === 'drawn';
  const others = d.members.length - 1;

  async function go() {
    const what = ask;
    setBusy(true);
    try {
      if (what === 'cancel') {
        await run('group_cancel', {}, (x) => ({ ...x, group: { ...x.group, status: 'cancelled', invite_token: null } }));
        toast('Group cancelled. Everyone has been told.', 'success');
        setAsk(null);
      } else {
        await run('group_delete');
        pageCache.drop(`group:${g.id}`);
        pageCache.drop('groups_mine');
        pageCache.drop('dashboard');
        toast(`“${g.name}” deleted`, 'success');
        navigate('/groups');
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="danger-zone">
      <h3>Danger zone</h3>
      <div className="row">
        {canCancel ? <Button small variant="ghost" className="danger-text" onClick={() => setAsk('cancel')}>Cancel group</Button> : null}
        <Button small variant="ghost" className="danger-text" onClick={() => { setTyped(''); setAsk('delete'); }}>Delete group</Button>
      </div>
      <p className="fine">
        {canCancel ? 'Cancelling stops the exchange but keeps the group visible to members. ' : ''}
        Deleting removes it for everyone, for good.
      </p>
      <Dialog open={ask != null} onClose={() => !busy && setAsk(null)} title={ask === 'delete' ? `Delete “${g.name}”?` : `Cancel “${g.name}”?`}>
        {ask === 'delete' ? (
          <>
            <ul className="checklist small">
              <li>The group, its members{g.status !== 'open' ? ', the pairings' : ''} and its exclusions are removed for everyone. This can’t be undone.</li>
              {others > 0 ? <li>{others} other {others === 1 ? 'member gets' : 'members get'} an update saying it was deleted.</li> : null}
            </ul>
            <label className="field">
              <span>Type <strong>DELETE</strong> to confirm</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </label>
          </>
        ) : (
          <ul className="checklist small">
            <li>{g.status === 'drawn' ? 'The pairings are removed and ' : ''}Nobody can join or draw names any more.</li>
            <li>Members keep seeing the group, marked as cancelled, and get an update.</li>
            <li>You can still delete it afterwards.</li>
          </ul>
        )}
        <div className="row">
          <Button variant="danger" loading={busy} disabled={ask === 'delete' && typed.trim().toUpperCase() !== 'DELETE'} onClick={go}>
            {ask === 'delete' ? 'Delete for everyone' : 'Cancel the group'}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAsk(null)}>Keep it</Button>
        </div>
      </Dialog>
    </div>
  );
}

function ExclusionsDialog({ open, onClose, d, run }: { open: boolean; onClose: () => void; d: GroupDetail; run: Run }) {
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
      if (excluded) { setA(''); setB(''); }
      const pairs = bothWays ? [[giver, receiver], [receiver, giver]] : [[giver, receiver]];
      await run('exclusion_set', { p_giver: giver, p_receiver: receiver, p_both_ways: bothWays, p_excluded: excluded }, (x) => {
        if (!x.organiser) return x;
        const rest = x.organiser.exclusions.filter((e) => !pairs.some(([gv, rc]) => e.giver_id === gv && e.receiver_id === rc));
        const added = excluded ? pairs.map(([giver_id, receiver_id]) => ({ giver_id, receiver_id })) : [];
        return { ...x, organiser: { ...x.organiser, exclusions: [...rest, ...added] } };
      });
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

function LeaveCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const soleOrganiser = d.me.role === 'organiser' && d.members.filter((m) => m.role === 'organiser').length === 1;
  const alone = d.members.length === 1;
  const drawn = d.group.status === 'drawn';

  async function leave() {
    setBusy(true);
    try {
      await run('group_leave');
      pageCache.drop(`group:${d.group.id}`);
      pageCache.drop('groups_mine');
      toast('You left the group', 'success');
      navigate('/groups');
    } catch (e) {
      toast(errorText(e), 'error');
      setBusy(false);
    }
  }
  return (
    <div className="leave">
      <button className="link danger small" onClick={() => setAsk(true)}>Leave group</button>
      <Dialog open={ask} onClose={() => !busy && setAsk(false)} title={`Leave “${d.group.name}”?`}>
        <ul className="checklist small">
          {alone ? <li>You’re the only member, so leaving cancels the group.</li> : null}
          {!alone && soleOrganiser ? <li>You’re the only organiser. The longest-standing member takes over.</li> : null}
          {drawn && d.me.participating && !alone ? <li>Names have been drawn, so the organiser will need to re-run the draw and everyone gets a new match.</li> : null}
          <li>You can only come back if someone invites you again.</li>
        </ul>
        <div className="row">
          <Button variant="danger" loading={busy} onClick={leave}>Leave group</Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAsk(false)}>Stay</Button>
        </div>
      </Dialog>
    </div>
  );
}

/** For everyone in the group: one tap to share the invite link. */
function ShareButton({ name, token }: { name: string; token: string }) {
  const toast = useToast();
  async function share() {
    const url = inviteUrl(token);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: name, text: `Join our Secret Santa “${name}”!`, url });
        track('invite_sent', { channel: 'link', method: 'share' });
      } catch {
        /* cancelled */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Invite link copied. Paste it to anyone you’d like to invite.', 'success');
    } catch {
      window.prompt('Copy this invite link:', url);
    }
    track('invite_sent', { channel: 'link', method: 'copy' });
  }
  return (
    <Button variant="secondary" className="hero-share" onClick={share}><Emoji e="🔗" /> Share invite link</Button>
  );
}

/** Nudge to write a wishlist, shown in groups until there is one. */
function WishlistNudge({ drawn }: { drawn: boolean }) {
  return (
    <div className="wish-nudge" role="note">
      <span className="wish-nudge-icon" aria-hidden><Emoji e="📝" /></span>
      <div>
        <strong>Add your wishlist</strong>
        <p className="muted small">
          {drawn
            ? 'Your Secret Santa is shopping now. A few ideas, sizes or things you love make their job much easier.'
            : 'Your Secret Santa will see it once names are drawn. A few ideas, sizes or things you love go a long way.'}
        </p>
      </div>
      <Link to="/profile" className="btn btn-secondary btn-small">Write my wishlist</Link>
    </div>
  );
}
