import { useEffect } from 'react';
import { track } from '../analytics';
import { config } from '../config';
import { PageHeader } from '../ui';

export function Privacy() {
  useEffect(() => track('privacy_viewed'), []);
  return (
    <div className="narrow prose">
      <PageHeader eyebrow="Plain-language notice" title="Privacy" />
      <h2>What we collect, and why</h2>
      <ul>
        <li>
          <strong>Your work email, briefly.</strong> You sign in with your company Google account. Google tells us your
          email address and name; we use the address only to check you work here, and keep a one-way scrambled fingerprint
          of it (a salted hash) so we can recognise you next time. The address itself is never stored, and we don’t keep
          the name Google sends unless you choose it as your display name. We never get your Google password or access to
          your mailbox, calendar or files. That is also why this app cannot email you.
        </li>
        <li><strong>Your display name, country, optional team and avatar.</strong> Shown to people in your groups; your country also counts towards the company-wide totals.</li>
        <li><strong>Your wishlist and gift preferences.</strong> Shown only to the person who draws you.</li>
        <li><strong>Your groups, draw results and gift status.</strong> Needed to run the exchange.</li>
        <li>
          <strong>Signed-in devices.</strong> A label like “iPhone · Safari” and when it was last used, so you can sign
          devices out. No IP addresses are stored.
        </li>
        <li>
          <strong>Anonymous usage events</strong> (unless you opt out), like “joined a group” or “marked a gift as given”,
          recorded under a random ID that is not linked to your email. We use them to see what works and to improve the
          app. They never include names, wishlists, messages or pairings.
        </li>
      </ul>
      <h2>Who can see what</h2>
      <ul>
        <li>After the draw you see who <em>you</em> are gifting. Nobody outside your group ever sees pairings.</li>
        <li>
          Each group’s organiser chooses, before the draw, when members see the full list of who has whom: either
          once they have unwrapped their own match, or only when the exchange closes. The group page shows which.
        </li>
        <li>Organisers have no special view of the draw: they follow the same rule as everyone else.</li>
        <li>
          Your wishlist, including any shopping links, is shown only to your Secret Santa. What you say you received is
          shown to your group; a thank-you note is shown only to your Santa. Your guess at who your Santa is stays
          private; once pairings are revealed, the group sees only whether people guessed right.
        </li>
        <li>
          The people you’d love as your Santa are seen by nobody, and deleted when the group closes. Messages are only
          between you and the other person in that conversation; your Santa’s name is hidden from you until the reveal.
          Messages are deleted 30 days after the group closes, or straight away if the draw is redone.
        </li>
        <li>Everyone at the company can see the dashboard: group names, sizes and progress counts, never people’s names. Private groups are left off it; only their members see them.</li>
        <li>Platform admins can hide groups and deactivate accounts. They cannot browse pairings through the app.</li>
      </ul>
      <h2>Your controls</h2>
      <ul>
        <li>Turn usage analytics off any time. Turning it off also deletes what was collected.</li>
        <li>Download a copy of your data, or delete everything, from <em>Devices &amp; privacy</em>.</li>
        <li>
          If you delete your data after a draw, your group’s organiser is asked to re-run the draw. They are not told it
          was you.
        </li>
      </ul>
      <h2>Questions</h2>
      <p>Contact {config.privacyContact}.</p>
    </div>
  );
}
