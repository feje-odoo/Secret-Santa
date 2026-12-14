import { useEffect, useRef, useState, type FormEvent } from 'react';
import { groupDo, rpc, type GroupDetail, type RevealMode } from '../api';
import { useMe } from '../auth';
import { pageCache } from '../cache';
import { CountrySelect, canonicalCountry } from '../countries';
import { CardSkeleton } from '../components/Skeleton';
import { config } from '../config';
import { tidyCountry, todayIso } from '../format';
import { Link, navigate } from '../router';
import { Button, Field, LoadError, Notice, PageHeader, errorText, useLoad, useToast, Emoji } from '../ui';

const EMOJIS = ['🎁', '🎄', '⛄', '🦌', '🌟', '🍪', '🧦', '🔔', '🍷', '☕', '🎅', '❄️'];
const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'INR', 'SGD', 'CHF', 'SEK', 'PLN'];

type Form = {
  name: string; description: string; emoji: string; department: string; country: string;
  budget_min: string; budget_max: string; currency: string;
  exchange_date: string; draw_date: string; signup_deadline: string;
  max_participants: string; open_to_all: boolean; private: boolean; organiser_participating: boolean;
  reveal_mode: RevealMode;
};

const blank = (country: string): Form => ({
  name: '', description: '', emoji: '🎁', department: '', country,
  budget_min: '', budget_max: '', currency: config.defaultCurrency,
  exchange_date: '', draw_date: '', signup_deadline: '',
  max_participants: '', open_to_all: false, private: false, organiser_participating: true,
  reveal_mode: 'at_close',
});

export function GroupForm({ groupId }: { groupId?: string }) {
  const editing = Boolean(groupId);
  // After the draw only the details can change; who can join and the secret are fixed.
  const toast = useToast();
  const me = useMe();
  const existing = useLoad(async () => (groupId ? rpc<GroupDetail>('group_get', { p_group: groupId }) : null), [groupId], groupId ? `group:${groupId}` : undefined);
  const [form, setForm] = useState<Form>(() => blank(canonicalCountry(me.country)));
  const [more, setMore] = useState(false);
  const drawn = editing && existing.data?.group.status === 'drawn';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fill the form once: a background refresh must not overwrite what's being typed.
  const filled = useRef(false);
  useEffect(() => {
    const g = existing.data?.group;
    if (!g || filled.current) return;
    filled.current = true;
    setForm({
      name: g.name, description: g.description, emoji: g.emoji, department: g.department ?? '', country: canonicalCountry(g.country),
      budget_min: g.budget_min?.toString() ?? '', budget_max: g.budget_max?.toString() ?? '', currency: g.currency,
      exchange_date: g.exchange_date, draw_date: g.draw_date ?? '', signup_deadline: g.signup_deadline ?? '',
      max_participants: g.max_participants?.toString() ?? '', open_to_all: g.open_to_all, private: Boolean(g.private),
      organiser_participating: existing.data!.me.participating,
      reveal_mode: g.reveal_mode,
    });
    setMore(Boolean(g.draw_date || g.signup_deadline || g.max_participants || g.description));
  }, [existing.data]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setVisibility = (v: 'ask' | 'open' | 'private') =>
    setForm((f) => ({ ...f, private: v === 'private', open_to_all: v === 'open' }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) return setError('Give your group a name.');
    if (!form.exchange_date) return setError('Pick the day you’ll swap gifts.');
    const { organiser_participating, ...rest } = form;
    const data: Record<string, unknown> = { ...rest, country: tidyCountry(rest.country) };
    if (drawn) {
      for (const k of ['private', 'open_to_all', 'reveal_mode', 'draw_date', 'signup_deadline', 'max_participants']) delete data[k];
    }
    setBusy(true);
    pageCache.drop('groups_mine');
    pageCache.drop('dashboard');
    try {
      // One round trip: the answer carries the group as it now looks, so the
      // group page opens straight away without loading it again.
      if (editing) {
        const { view } = await groupDo('group_update', { p_group: groupId, p_data: data });
        if (view) pageCache.set(`group:${groupId}`, view);
        toast('Group updated', 'success');
        navigate(`/g/${groupId}`);
      } else {
        const { result, view } = await groupDo<{ id: string }>('group_create', { p_data: { ...data, organiser_participating } });
        if (view) pageCache.set(`group:${result.id}`, view);
        navigate(`/g/${result.id}`);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (editing && existing.loading && !existing.data) return <div className="narrow"><CardSkeleton lines={8} /></div>;
  if (editing && existing.error) return <div className="narrow"><LoadError error={existing.error} retry={existing.reload} /></div>;
  if (editing && existing.data && existing.data.group.status !== 'open' && existing.data.group.status !== 'drawn') {
    return (
      <div className="narrow">
        <Notice kind="info">This group has {existing.data.group.status === 'completed' ? 'finished' : 'been cancelled'}, so its details can no longer change.</Notice>
        <Link to={`/g/${groupId}`}>Back to the group</Link>
      </div>
    );
  }

  return (
    <div className="narrow">
      <PageHeader eyebrow={editing ? 'Edit group' : 'New group'} title={editing ? form.name || 'Edit group' : 'Start a Secret Santa'} />
      <form className="card form-stack" onSubmit={submit} noValidate>
        {drawn ? (
          <Notice kind="info">
            Names have been drawn, so who can join and when matches are revealed stay as they are. Everyone else gets an update if you
            change the exchange date or the budget.
          </Notice>
        ) : null}
        <Field id="g-name" label="Group name">
          <input id="g-name" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={80} placeholder="e.g. Sales Team Elves" autoFocus={!editing} />
        </Field>
        <fieldset className="field emoji-field">
          <legend>Icon</legend>
          <div className="emoji-grid" role="radiogroup" aria-label="Group icon">
            {EMOJIS.map((x) => (
              <button key={x} type="button" role="radio" aria-checked={form.emoji === x}
                className={`emoji-choice${form.emoji === x ? ' selected' : ''}`} onClick={() => set('emoji', x)}>
                <Emoji e={x} label={x} />
              </button>
            ))}
          </div>
        </fieldset>

        <Field id="g-date" label="Exchange date" hint="The day you’ll swap gifts.">
          <input id="g-date" type="date" min={todayIso()} value={form.exchange_date} onChange={(e) => set('exchange_date', e.target.value)} />
        </Field>

        <div className="form-row">
          <Field id="g-min" label="Budget from">
            <input id="g-min" type="number" inputMode="decimal" min={0} step="1" value={form.budget_min} onChange={(e) => set('budget_min', e.target.value)} placeholder="10" />
          </Field>
          <Field id="g-max" label="Budget up to">
            <input id="g-max" type="number" inputMode="decimal" min={0} step="1" value={form.budget_max} onChange={(e) => set('budget_max', e.target.value)} placeholder="20" />
          </Field>
          <Field id="g-cur" label="Currency">
            <select id="g-cur" value={form.currency} onChange={(e) => set('currency', e.target.value)}>
              {[...new Set([form.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
        </div>

        <div className="form-row">
          <Field id="g-country" label="Country" hint="Helps people find groups near them.">
            <CountrySelect id="g-country" value={form.country} onChange={(v) => set('country', v)} emptyLabel="No particular country" />
          </Field>
          <Field id="g-dept" label="Team (optional)" hint="Lets people filter by team.">
            <input id="g-dept" value={form.department} onChange={(e) => set('department', e.target.value)} maxLength={60} placeholder="e.g. Sales" />
          </Field>
        </div>

        {drawn ? null : <>
        <fieldset className="field choice">
          <legend>Who can see and join this group?</legend>
          <label className="check">
            <input type="radio" name="visibility" checked={!form.private && !form.open_to_all} onChange={() => setVisibility('ask')} />
            <span><strong>Everyone can see it and ask to join.</strong> It’s listed on the Company page, and you approve each request.</span>
          </label>
          <label className="check">
            <input type="radio" name="visibility" checked={!form.private && form.open_to_all} onChange={() => setVisibility('open')} />
            <span><strong>Everyone can see it and join straight away.</strong> Good for big, open groups.</span>
          </label>
          <label className="check">
            <input type="radio" name="visibility" checked={form.private} onChange={() => setVisibility('private')} />
            <span><strong><Emoji e="🔒" /> Private.</strong> Hidden from the Company page. Only people you send the invite link to can join.</span>
          </label>
          <p className="field-hint">Your invite link works whichever you pick.</p>
        </fieldset>

        <fieldset className="field choice">
          <legend>When can people see who has whom?</legend>
          <label className="check">
            <input type="radio" name="reveal_mode" checked={form.reveal_mode === 'at_close'} onChange={() => set('reveal_mode', 'at_close')} />
            <span><strong>Keep it secret until the end.</strong> The full list appears when the exchange closes. Everyone can play <em>Guess your Santa</em> until then.</span>
          </label>
          <label className="check">
            <input type="radio" name="reveal_mode" checked={form.reveal_mode === 'after_unwrap'} onChange={() => set('reveal_mode', 'after_unwrap')} />
            <span><strong>Once they’ve unwrapped their own match.</strong> Everyone sees the full list, including who their own Santa is, so there’s little to guess.</span>
          </label>
          <p className="field-hint">You can change this until the draw. After that it’s fixed, so nobody gets a surprise.</p>
        </fieldset>
        </>}

        {!editing ? (
          <label className="check">
            <input type="checkbox" checked={form.organiser_participating} onChange={(e) => set('organiser_participating', e.target.checked)} />
            <span><strong>I’m taking part too.</strong> Untick this if you’re only organising.</span>
          </label>
        ) : null}

        {drawn ? (
          <Field id="g-desc" label="Description">
            <textarea id="g-desc" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="Theme, where you'll meet, any house rules…" />
          </Field>
        ) : (
        <button type="button" className="link disclosure" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          {more ? '− Fewer options' : '+ More options (description, draw date, deadline, size)'}
        </button>
        )}
        {more && !drawn ? (
          <div className="form-stack">
            <Field id="g-desc" label="Description">
              <textarea id="g-desc" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="Theme, where you'll meet, any house rules…" />
            </Field>
            <div className="form-row">
              <Field id="g-draw" label="Automatic draw date" hint="Leave empty to draw by hand.">
                <input id="g-draw" type="date" min={todayIso()} max={form.exchange_date || undefined} value={form.draw_date} onChange={(e) => set('draw_date', e.target.value)} />
              </Field>
              <Field id="g-dead" label="Sign-up deadline">
                <input id="g-dead" type="date" min={todayIso()} max={form.draw_date || form.exchange_date || undefined} value={form.signup_deadline} onChange={(e) => set('signup_deadline', e.target.value)} />
              </Field>
            </div>
            <Field id="g-max-p" label="Maximum people (optional)">
              <input id="g-max-p" type="number" inputMode="numeric" min={3} max={500} value={form.max_participants} onChange={(e) => set('max_participants', e.target.value)} />
            </Field>
          </div>
        ) : null}

        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="form-actions">
          <Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Create group'}</Button>
          <Link to={editing ? `/g/${groupId}` : '/groups'} className="btn btn-ghost">Cancel</Link>
        </div>
      </form>
    </div>
  );
}
