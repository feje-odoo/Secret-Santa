import { Emoji } from '../ui';
import { config } from '../config';
import { Link } from '../router';
import { GoogleSignInButton, PrivacyPoints, useWarmUp } from './SignIn';

export function Landing() {
  useWarmUp();
  const org = config.orgName;
  return (
    <div className="welcome">
      <section className="welcome-card">
        <div className="welcome-art" aria-hidden>
          <span className="parcel parcel-mini parcel-a"><span className="parcel-bow" /></span>
          <span className="welcome-mark"><Emoji e="🎁" /></span>
          <span className="parcel parcel-mini parcel-b"><span className="parcel-bow" /></span>
        </div>
        <p className="eyebrow">{config.appName}{org ? ` · ${org}` : ''}</p>
        <h1 className="display welcome-title">
          Secret Santa<br /><em>for {config.orgPeople}</em>
        </h1>
        <p className="lede welcome-lede">Join a group, draw names and swap gifts with colleagues{org ? ` across ${org}` : ''}.</p>

        <GoogleSignInButton large label={org ? `Log in with your ${org} account` : 'Log in with your work account'} />
        <PrivacyPoints compact />

        {config.emailEnabled ? (
          <p className="fine center"><Link to="/signin">Use a one-time email code instead</Link></p>
        ) : null}
      </section>

      <ol className="mini-steps" aria-label="How it works">
        <li><span aria-hidden><Emoji e="👋" /></span><span><strong>Join</strong> a group, or start one</span></li>
        <li><span aria-hidden><Emoji e="🎲" /></span><span><strong>Draw</strong> names in secret</span></li>
        <li><span aria-hidden><Emoji e="🎁" /></span><span><strong>Gift</strong> and celebrate</span></li>
      </ol>
      <p className="fine center"><Link to="/privacy">How we handle your data</Link></p>
    </div>
  );
}
