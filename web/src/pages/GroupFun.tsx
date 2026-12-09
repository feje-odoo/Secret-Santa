import { useEffect, useState } from 'react';
import type { GroupDetail } from '../api';
import { linkSite } from '../links';
import { Avatar, Button, errorText, useToast } from '../ui';
import type { Run } from './Group';

const first = (name: string) => name.split(' ')[0];

/** Shopping links on the wishlist of the person you're gifting. */
export function WishLinks({ links }: { links?: string[] }) {
  if (!links?.length) return null;
  return (
    <div className="wish-links">
      <dt>Shopping links</dt>
      <dd>
        <ul>
          {links.map((l) => (
            <li key={l}>
              <a href={l} target="_blank" rel="noopener noreferrer nofollow" title={l}>
                🔗 {linkSite(l)} <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </dd>
    </div>
  );
}

/** The thank-you note the person you're gifting sent you. */
export function ThanksReceived({ text, name }: { text?: string | null; name: string }) {
  if (!text) return null;
  return (
    <div className="thanks-note" role="note">
      <p className="eyebrow">💌 A thank-you from {first(name)}</p>
      <p className="thanks-text">{text}</p>
    </div>
  );
}

/** After your gift arrives: say what it was (everyone sees) and thank your Santa (only they see). */
export function GiftNotesCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const mine = d.my_gift;
  const [got, setGot] = useState(mine?.note ?? '');
  const [thanks, setThanks] = useState(mine?.thanks ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setGot(mine?.note ?? ''), [mine?.note]);
  useEffect(() => setThanks(mine?.thanks ?? ''), [mine?.thanks]);
  if (!mine?.received) return null;

  const gotChanged = got.trim() !== (mine.note ?? '');
  const thanksChanged = thanks.trim() !== (mine.thanks ?? '');

  async function save() {
    setBusy(true);
    try {
      if (gotChanged) {
        await run('gift_note_set', { p_kind: 'got', p_text: got.trim() || null }, (x) =>
          x.my_gift ? { ...x, my_gift: { ...x.my_gift, note: got.trim() || null } } : x);
      }
      if (thanksChanged) {
        await run('gift_note_set', { p_kind: 'thanks', p_text: thanks.trim() || null }, (x) =>
          x.my_gift ? { ...x, my_gift: { ...x.my_gift, thanks: thanks.trim() || null } } : x);
      }
      toast(thanksChanged && thanks.trim() && !mine!.thanks ? 'Sent! Your Santa will get your note.' : 'Saved', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card gift-notes">
      <h2>Tell us about it</h2>
      <div className="field">
        <label htmlFor="gn-got">What did you get?</label>
        <input id="gn-got" value={got} onChange={(e) => setGot(e.target.value)} maxLength={140} placeholder="e.g. Fluffy socks and a mystery novel" />
        <p className="field-hint">Shown to everyone in the group, in the list of gifts.</p>
      </div>
      <div className="field">
        <label htmlFor="gn-thanks">Thank your Secret Santa</label>
        <textarea id="gn-thanks" rows={2} value={thanks} onChange={(e) => setThanks(e.target.value)} maxLength={500} placeholder="Thank you, mystery elf! I love it." />
        <p className="field-hint">Only your Santa reads this. You don’t need to know who they are.</p>
      </div>
      <Button small loading={busy} disabled={!gotChanged && !thanksChanged} onClick={save}>
        {thanksChanged && thanks.trim() && !mine.thanks ? 'Save and send thanks' : 'Save'}
      </Button>
    </section>
  );
}

/** Gifts in the order they arrived: "1. Priya got fluffy socks". */
export function GiftFeed({ d }: { d: GroupDetail }) {
  const feed = d.gift_feed ?? [];
  if (!feed.length) return null;
  const named = feed.some((f) => f.giver);
  return (
    <section className="card gift-feed">
      <h2>{named ? 'Who gave what' : 'Gifts so far'} <span className="count">{feed.length}</span></h2>
      <p className="muted small">In the order they arrived.{named ? '' : ' Santas are named once the pairings are revealed.'}</p>
      <ol className="feed-list">
        {feed.map((f, i) => (
          <li key={`${f.receiver}-${i}`}>
            <span className="feed-rank" aria-hidden>{i + 1}</span>
            <span className="feed-body">
              <span className="feed-who">
                {f.giver ? (
                  <>
                    <Avatar name={f.giver} emoji={f.giver_emoji} bg={f.giver_bg} sticker={f.giver_sticker} size="xs" />
                    <strong>{f.giver}</strong> <span className="muted">gave</span>{' '}
                  </>
                ) : null}
                <Avatar name={f.receiver} emoji={f.receiver_emoji} bg={f.receiver_bg} sticker={f.receiver_sticker} size="xs" />
                <strong>{f.receiver}</strong>
                {f.giver ? null : <span className="muted"> got their gift</span>}
              </span>
              <span className="feed-gift">{f.note ? <>🎁 {f.note}</> : <span className="muted">🎁 A surprise</span>}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Guess who your Santa is, while it's still a secret. */
export function GuessCard({ d, run }: { d: GroupDetail; run: Run }) {
  const toast = useToast();
  const guess = d.guess;
  const [choice, setChoice] = useState(guess?.guessed_id ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setChoice(guess?.guessed_id ?? ''), [guess?.guessed_id]);
  if (!guess?.open) return null;

  const options = d.members.filter((m) => m.participating && !m.is_me);
  const current = options.find((m) => m.id === guess.guessed_id);
  const made = d.guesses?.made ?? 0;
  const unwrapFirst = d.group.reveal_mode === 'after_unwrap';

  async function save(id: string | null) {
    setBusy(true);
    try {
      await run('guess_set', { p_user: id }, (x) =>
        x.guess ? { ...x, guess: { ...x.guess, guessed_id: id } } : x);
      toast(id ? 'Guess locked in. We’ll see at the reveal!' : 'Guess cleared', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card guess-card">
      <h2>🕵️ Guess your Secret Santa</h2>
      <p className="muted">
        Who do you think is gifting you? Nobody sees your guess.
        {unwrapFirst ? ' Guess before you unwrap your match: after that you’ll see everyone’s pairings.' : ' Find out if you were right at the big reveal.'}
      </p>
      <div className="row guess-row">
        <select aria-label="Your guess" value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">Pick someone…</option>
          {options.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
        </select>
        <Button small loading={busy} disabled={!choice || choice === guess.guessed_id} onClick={() => save(choice)}>
          {guess.guessed_id ? 'Change guess' : 'Lock in my guess'}
        </Button>
        {guess.guessed_id ? <button type="button" className="link" onClick={() => save(null)} disabled={busy}>Clear</button> : null}
      </div>
      <p className="small muted guess-status">
        {current ? <>Your guess: <strong>{current.display_name}</strong>. </> : null}
        {made === 0 ? 'Nobody has guessed yet. Be the first!' : `${made} ${made === 1 ? 'person has' : 'people have'} made a guess.`}
      </p>
    </section>
  );
}

/** Once the pairings are visible: were you right, and who else was? */
export function GuessResults({ d }: { d: GroupDetail }) {
  const guess = d.guess;
  const all = d.guesses;
  if (guess?.open) return null;
  if (!all || all.made === 0 || all.correct === null) {
    return null;
  }
  const mine = guess?.guessed_id ? d.members.find((m) => m.id === guess.guessed_id) : undefined;
  return (
    <section className="card guess-results">
      <h2>🕵️ Guess your Santa: results</h2>
      {guess?.guessed_id ? (
        <p className={`guess-verdict ${guess.correct ? 'right' : 'wrong'}`}>
          {guess.correct
            ? <>You guessed <strong>{mine?.display_name ?? 'right'}</strong>, and you were spot on! 🎯</>
            : <>You guessed <strong>{mine?.display_name ?? 'someone else'}</strong>. Not this time! Check the list to see who it was.</>}
        </p>
      ) : null}
      <p className="muted">
        {all.correct} of {all.made} {all.made === 1 ? 'guess was' : 'guesses were'} right.
      </p>
      {all.sherlocks?.length ? (
        <p className="sherlocks">
          <span aria-hidden>🔍</span> Super sleuths: {all.sherlocks.join(', ')}
        </p>
      ) : null}
    </section>
  );
}
