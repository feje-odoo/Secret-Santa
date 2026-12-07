import { config } from '../config';
import { Link } from '../router';

export function Landing() {
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">{config.appName} · for colleagues only</p>
          <h1 className="display">
            Draw names.<br />
            Swap gifts.<br />
            <em>Keep the secret.</em>
          </h1>
          <p className="lede">
            Start a Secret Santa for your team in under a minute. Invite colleagues, let the draw pick who gifts whom,
            and see the whole company join in.
          </p>
          <div className="hero-actions">
            <Link to="/signin" className="btn btn-primary btn-lg">Sign in with your work account</Link>
          </div>
          <p className="fine">
            {config.emailEnabled
              ? 'No password. Sign in with Google or a one-time email code. We never keep your email address.'
              : 'No password: just your work Google account. We never keep your email address.'}
          </p>
        </div>
        <div className="hero-art" aria-hidden>
          <div className="tag tag-float tag-a"><span className="tag-hole" />To: <strong>someone lovely</strong></div>
          <div className="parcel parcel-big"><span className="parcel-bow" /></div>
          <div className="parcel parcel-small"><span className="parcel-bow" /></div>
          <div className="tag tag-float tag-b"><span className="tag-hole" />From: <strong>🤫</strong></div>
        </div>
      </section>

      <section className="steps" aria-label="How it works">
        {[
          ['1', 'Start a group', 'Name it, set a budget and an exchange date. Share one link with your team.'],
          ['2', 'Draw names', 'One click (or automatically on the draw date). Everyone gives once and receives once.'],
          ['3', 'Unwrap your match', 'See who you are gifting, with their wishlist. Nobody else can see it, not even the organiser.'],
          ['4', 'Celebrate', 'Mark gifts as given and received. See who has whom once you’ve unwrapped yours, or save it for the finale. Your organiser decides.'],
        ].map(([n, t, d]) => (
          <article key={n} className="step">
            <span className="step-num">{n}</span>
            <h3>{t}</h3>
            <p>{d}</p>
          </article>
        ))}
      </section>

      <section className="promise card">
        <h2>Private by design</h2>
        <ul className="checklist">
          <li>Sign in with your work Google account. Your email is used only to check you work here. We store a scrambled fingerprint of it, never the address.</li>
          <li>You only ever see who <em>you</em> are gifting. Pairings are locked on the server, not just hidden on screen.</li>
          <li>The company dashboard shows counts only: how many groups, how many gifts. Never names.</li>
          <li>You can download or delete everything about you at any time.</li>
        </ul>
        <Link to="/privacy">Read the privacy notice</Link>
      </section>
    </div>
  );
}
