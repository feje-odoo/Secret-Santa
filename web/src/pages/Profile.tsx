import { useEffect, useState, type FormEvent } from 'react';
import { rpc, type Me, type Preferences } from '../api';
import { track } from '../analytics';
import { useAuth, useMe } from '../auth';
import { AvatarPicker, type AvatarChoice } from '../components/AvatarPicker';
import { CountrySelect, canonicalCountry } from '../countries';
import { DeleteMyData } from '../components/DeleteMyData';
import { CardSkeleton } from '../components/Skeleton';
import { tidyCountry } from '../format';
import { MAX_LINKS, linkSite, tidyLink } from '../links';
import { Link } from '../router';
import { Button, Field, LoadError, PageHeader, errorText, useLoad, useToast } from '../ui';

export function Profile() {
  const me = useMe();
  const { setMe } = useAuth();
  const toast = useToast();
  const prefs = useLoad(() => rpc<Preferences>('preferences_get'), [], 'prefs');
  const [name, setName] = useState(me.display_name);
  const [department, setDepartment] = useState(me.department ?? '');
  const [country, setCountry] = useState(canonicalCountry(me.country));
  const [avatar, setAvatar] = useState<AvatarChoice>({
    emoji: me.avatar_emoji ?? null, bg: me.avatar_bg ?? null, sticker: me.avatar_sticker ?? null,
  });
  const [p, setP] = useState<Preferences | null>(null);
  const [busy, setBusy] = useState<'profile' | 'prefs' | null>(null);

  useEffect(() => {
    if (prefs.data) setP(prefs.data);
  }, [prefs.data]);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!tidyCountry(country)) {
      toast('Add the country you’re based in.', 'error');
      document.getElementById('p-country')?.focus();
      return;
    }
    setBusy('profile');
    try {
      setMe(await rpc<Me>('profile_update', {
        p_display_name: name,
        p_department: department || null,
        p_avatar_emoji: avatar.emoji,
        // An empty string clears these; null would keep the old value.
        p_country: tidyCountry(country),
        p_avatar_bg: avatar.bg ?? '',
        p_avatar_sticker: avatar.sticker ?? '',
      }));
      toast('Profile saved', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function savePrefs(e: FormEvent) {
    e.preventDefault();
    if (!p) return;
    const raw = (p.links ?? []).map((l) => l.trim()).filter(Boolean);
    const links = raw.map(tidyLink);
    const bad = links.findIndex((l) => l === null);
    if (bad >= 0) {
      toast(`“${raw[bad]}” doesn’t look like a web address. Paste the full link from the shop.`, 'error');
      return;
    }
    setBusy('prefs');
    try {
      const saved = await rpc<Preferences>('preferences_update', { p_prefs: { ...p, links } });
      setP(saved);
      setMe({ ...me, has_wishlist: Boolean(saved.wishlist.trim() || saved.likes.trim() || saved.links?.length) });
      track('profile_preferences_saved', { has_wishlist: p.wishlist.trim() !== '', remote: p.remote });
      toast('Wishlist saved. Your Secret Santa will see it.', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  const setPref = <K extends keyof Preferences>(k: K, v: Preferences[K]) => setP((x) => (x ? { ...x, [k]: v } : x));

  return (
    <div className="narrow">
      <PageHeader eyebrow="You" title="Profile & wishlist" />

      <form className="card form-stack" onSubmit={saveProfile}>
        <h2>About you</h2>
        <AvatarPicker name={name} value={avatar} onChange={setAvatar} />
        <Field id="p-name" label="Display name">
          <input id="p-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        </Field>
        <div className="form-row">
          <Field id="p-country" label="Country">
            <CountrySelect id="p-country" value={country} onChange={setCountry} required />
          </Field>
          <Field id="p-dept" label="Team">
            <input id="p-dept" value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={60} />
          </Field>
        </div>
        <Button type="submit" variant="secondary" loading={busy === 'profile'}>Save profile</Button>
      </form>

      {prefs.error ? <LoadError error={prefs.error} retry={prefs.reload} /> : null}
      {!p ? (prefs.loading ? <CardSkeleton lines={5} /> : null) : (
        <form className="card form-stack" onSubmit={savePrefs}>
          <h2>Your wishlist</h2>
          <p className="muted">Only the person who draws you can see this, in every group you’re in.</p>
          <Field id="w-list" label="Wishlist" hint="Ideas, links, sizes. Anything that helps.">
            <textarea id="w-list" rows={4} value={p.wishlist} onChange={(e) => setPref('wishlist', e.target.value)} maxLength={2000} placeholder="Good coffee beans, a paperback thriller, fun socks (size 8)…" />
          </Field>
          <LinksEditor links={p.links ?? []} onChange={(l) => setPref('links', l)} />
          <div className="form-row">
            <Field id="w-likes" label="I love">
              <textarea id="w-likes" rows={2} value={p.likes} onChange={(e) => setPref('likes', e.target.value)} maxLength={1000} placeholder="Dark chocolate, plants, board games" />
            </Field>
            <Field id="w-dislikes" label="Not for me">
              <textarea id="w-dislikes" rows={2} value={p.dislikes} onChange={(e) => setPref('dislikes', e.target.value)} maxLength={1000} placeholder="Scented candles, mugs (I have 40)" />
            </Field>
          </div>
          <Field id="w-avoid" label="Please avoid" hint="Allergies, dietary needs, things you can’t have.">
            <input id="w-avoid" value={p.avoid} onChange={(e) => setPref('avoid', e.target.value)} maxLength={1000} placeholder="Nuts, alcohol" />
          </Field>
          <Field id="w-note" label="A note to your Secret Santa">
            <input id="w-note" value={p.note} onChange={(e) => setPref('note', e.target.value)} maxLength={1000} placeholder="Surprise me!" />
          </Field>
          <h3>Delivery</h3>
          <label className="check">
            <input type="checkbox" checked={p.remote} onChange={(e) => setPref('remote', e.target.checked)} />
            <span>I work remotely, so my gift may need to be posted.</span>
          </label>
          <Field id="w-delivery" label={p.remote ? 'Where should it be sent?' : 'Where can people find you?'} hint={p.remote ? 'Only your Secret Santa sees this. Share only what you’re comfortable with.' : 'e.g. desk number, floor, office.'}>
            <textarea id="w-delivery" rows={2} value={p.delivery} onChange={(e) => setPref('delivery', e.target.value)} maxLength={500} />
          </Field>
          <Button type="submit" loading={busy === 'prefs'}>Save wishlist</Button>
        </form>
      )}

      <section className="card">
        <h2>Delete my data</h2>
        <p className="muted">
          Remove your profile, wishlist, group memberships and everything else the app holds about you, for good. You can
          also <Link to="/settings">download a copy</Link> first.
        </p>
        <div className="row">
          <DeleteMyData id="profile-confirm-delete" />
        </div>
      </section>
    </div>
  );
}

/** Up to 5 shopping links from any shop. Only the person who draws you sees them. */
function LinksEditor({ links, onChange }: { links: string[]; onChange: (l: string[]) => void }) {
  const rows = links.length ? links : [''];
  const set = (i: number, v: string) => onChange(rows.map((x, j) => (j === i ? v : x)));
  return (
    <fieldset className="field links-editor">
      <legend>Shopping links <span className="muted">(optional)</span></legend>
      <p className="field-hint">Paste links to things you’d love, from any shop: Amazon, Flipkart, a local store… Up to {MAX_LINKS}.</p>
      {rows.map((l, i) => {
        const ok = l.trim() ? tidyLink(l) : null;
        return (
          <div key={i} className="link-row">
            <input
              type="text" inputMode="url" autoComplete="off" spellCheck={false} value={l} onChange={(e) => set(i, e.target.value)}
              placeholder="https://…" aria-label={`Shopping link ${i + 1}`} maxLength={500}
              aria-invalid={l.trim() && !ok ? true : undefined}
            />
            {ok ? <span className="link-site" aria-hidden>{linkSite(ok)}</span> : null}
            {rows.length > 1 || l ? (
              <button type="button" className="link link-remove" aria-label={`Remove link ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>
            ) : null}
          </div>
        );
      })}
      {rows.length < MAX_LINKS && rows[rows.length - 1].trim() ? (
        <button type="button" className="link" onClick={() => onChange([...rows, ''])}>+ Add another link</button>
      ) : null}
    </fieldset>
  );
}
