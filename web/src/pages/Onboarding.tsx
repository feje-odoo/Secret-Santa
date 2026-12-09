import { useEffect, useState, type FormEvent } from 'react';
import { holdRequestsUntil, rpcNow, type Me } from '../api';
import { track } from '../analytics';
import { returnTo, useAuth, useMe } from '../auth';
import { AvatarPicker, type AvatarChoice } from '../components/AvatarPicker';
import { config } from '../config';
import { CountryList } from '../countries';
import { tidyCountry } from '../format';
import { Link, navigate } from '../router';
import { Button, Field, useToast } from '../ui';
import { SUGGESTED_NAME_KEY } from './SignIn';

export { AVATARS } from '../avatars';

export function Onboarding() {
  const me = useMe();
  const { setMe } = useAuth();
  const toast = useToast();
  // Suggest the name Google gave us at sign-in (kept in this tab only until
  // the person confirms it here).
  const [name, setName] = useState(() => me.display_name || sessionStorage.getItem(SUGGESTED_NAME_KEY) || '');
  // No guess: everyone picks their own country.
  const [country, setCountry] = useState(me.country ?? '');
  const [countryError, setCountryError] = useState<string | null>(null);
  const [department, setDepartment] = useState(me.department ?? '');
  const [avatar, setAvatar] = useState<AvatarChoice>({
    emoji: me.avatar_emoji ?? null, bg: me.avatar_bg ?? null, sticker: me.avatar_sticker ?? null,
  });
  const [shareUsage, setShareUsage] = useState(!me.analytics_opt_out);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => track('onboarding_viewed'), []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('Choose the name colleagues will see.');
    if (!tidyCountry(country)) {
      setCountryError('Add the country you’re based in.');
      document.getElementById('country')?.focus();
      return;
    }
    const profile = {
      display_name: name.trim(),
      department: department.trim() || null,
      country: tidyCountry(country),
      avatar_emoji: avatar.emoji,
      avatar_bg: avatar.bg,
      avatar_sticker: avatar.sticker,
      analytics_opt_out: !shareUsage,
    };
    const save = rpcNow<Me>('onboarding_complete', {
      p_display_name: profile.display_name,
      p_department: profile.department,
      p_avatar_emoji: profile.avatar_emoji,
      p_analytics_opt_out: profile.analytics_opt_out,
      p_country: profile.country,
      p_avatar_bg: profile.avatar_bg,
      p_avatar_sticker: profile.avatar_sticker,
    });
    // Someone turning analytics off: nothing else is sent until that's saved.
    if (!shareUsage) holdRequestsUntil(save);

    // Go straight in; the save finishes in the background.
    sessionStorage.removeItem(SUGGESTED_NAME_KEY);
    setMe({ ...me, ...profile, onboarded: true });
    navigate(returnTo.take() ?? '/', { replace: true });
    save.then(setMe).catch(() => {
      // Back to this screen, with what they typed, to try again.
      setMe({ ...me, ...profile, onboarded: false });
      toast('We couldn’t save your profile. Please try again.', 'error');
    });
  }

  return (
    <div className="narrow onboarding">
      <p className="eyebrow">Welcome{config.orgName ? `, ${config.orgPeople}` : ''} 👋</p>
      <h1 className="display-sm">Set up your profile</h1>
      <p className="lede">Takes ten seconds. This is how colleagues will see you in Secret Santa.</p>
      <form className="card form-stack" onSubmit={submit}>
        <Field id="name" label="Your name" error={error}>
          <input id="name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={60} autoComplete="name" required />
        </Field>
        <div className="form-row">
          <Field id="country" label="Country" hint="Where you’re based. Groups can be found by country." error={countryError}>
            <input id="country" value={country} onChange={(e) => { setCountry(e.target.value); setCountryError(null); }} onBlur={() => setCountry(tidyCountry(country))}
              maxLength={60} autoComplete="off" list="countries" placeholder="Start typing your country" aria-required="true" />
            <CountryList />
          </Field>
          <Field id="dept" label="Team (optional)" hint="e.g. Sales, R&D, Marketing">
            <input id="dept" value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={60} />
          </Field>
        </div>

        <div className="field">
          <span className="field-label">Your avatar</span>
          <AvatarPicker name={name} value={avatar} onChange={setAvatar} />
        </div>

        <label className="check small">
          <input type="checkbox" checked={shareUsage} onChange={(e) => setShareUsage(e.target.checked)} />
          <span>
            Share anonymous usage counts (like “joined a group”) to help improve the app. Never your name, wishlist or
            matches. You can change this any time.
          </span>
        </label>
        <Button type="submit" block className="btn-lg">Let’s go</Button>
        <p className="fine center">
          Only your Secret Santa sees your wishlist. <Link to="/privacy">Privacy notice</Link>
        </p>
      </form>
    </div>
  );
}
