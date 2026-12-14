import { useEffect, type ReactNode } from 'react';
import { track } from '../analytics';
import { config } from '../config';
import { Link } from '../router';
import { PageHeader, Emoji } from '../ui';

/** How to use the app, start to finish. Reached from the "?" in the corner. */
export function Help() {
  useEffect(() => track('help_viewed'), []);
  const org = config.orgName ? ` at ${config.orgName}` : '';
  return (
    <div className="narrow prose help">
      <PageHeader eyebrow="Help" title="How it works" />
      <p className="lede">
        Secret Santa{org} in four steps: get into a group, add your wishlist, wait for the draw, then buy and swap
        gifts. Tap a topic below for the details.
      </p>

      <ol className="help-steps" aria-label="The four steps">
        <li><span aria-hidden><Emoji e="👥" /></span><strong>Join or start a group</strong></li>
        <li><span aria-hidden><Emoji e="📝" /></span><strong>Write your wishlist</strong></li>
        <li><span aria-hidden><Emoji e="🎲" /></span><strong>Names are drawn</strong></li>
        <li><span aria-hidden><Emoji e="🎁" /></span><strong>Buy, give, reveal</strong></li>
      </ol>

      <Topic icon="👋" title="Getting started">
        <ul>
          <li>Log in with your work Google account. There is no password to remember.</li>
          <li>
            The first time, set up your profile: your name, <strong>the country you’re based in</strong> (required, so
            groups can be found by country), your team if you like, and an avatar.
          </li>
          <li>You can change any of it later under your name (top right) → <strong>Profile &amp; wishlist</strong>.</li>
        </ul>
      </Topic>

      <Topic icon="✨" title="Finding and joining a group">
        <ul>
          <li>The <strong>Company</strong> page lists every group except private ones. Filter by stage, country or team, or search by name.</li>
          <li><strong>Join group</strong>: the group is open to everyone, so you’re in straight away.</li>
          <li><strong>Ask to join</strong>: the organiser gets your request and accepts or declines it. You’ll get an update either way, and you can cancel a request while it’s waiting.</li>
          <li><strong>Invite link</strong>: if someone sends you a link, open it and tap <strong>Join</strong>.</li>
          <li>Groups stop taking people once names are drawn, unless someone leaves (see <em>Leaving and re-draws</em>).</li>
        </ul>
      </Topic>

      <Topic icon="🎄" title="Starting your own group">
        <ul>
          <li>On the Company page, tap <strong>Start a group</strong>. Give it a name, the day you’ll swap gifts and a budget. Everything else is optional.</li>
          <li>
            <strong>Who can see and join</strong>: everyone can see it and ask to join (you approve), everyone can join
            straight away, or <strong><Emoji e="🔒" /> Private</strong>. A private group isn’t listed on the Company page, and only
            people with its invite link can join. Company-wide totals still count it, but never show its name.
          </li>
          <li>You can switch a group between public and private any time before the draw with <strong>Edit details</strong>.</li>
          <li><strong>When matches are shown</strong>: everyone can see who gifted whom once they’ve unwrapped their own, or only when the exchange closes.</li>
          <li>You can also set a sign-up deadline, a size limit and a date for the automatic draw. Change details any time before the draw with <strong>Edit details</strong>. After the draw you can still change the name, description, budget and exchange date; everyone gets an update if the date or budget changes. Who can join and when matches are revealed stay fixed.</li>
          <li>You can sit out of the draw and just organise: untick <strong>I’m taking part in the draw</strong> in Organiser tools.</li>
        </ul>
      </Topic>

      <Topic icon="🔗" title="Inviting people">
        <ul>
          <li>Anyone in a group can share its invite link: tap <strong>Share invite link</strong> at the top of the group.</li>
          <li>People with the link still need to log in with a work account to join.</li>
          <li>Organisers can make a new link (the old one stops working) or turn the link off in <strong>Organiser tools</strong>.</li>
          {config.emailEnabled ? <li>Organisers can also invite people by email. Each email gets a single-use link.</li> : null}
          <li>Requests to join appear at the top of the group for organisers, with <strong>Accept</strong> and <strong>Decline</strong>.</li>
        </ul>
      </Topic>

      <Topic icon="📝" title="Your wishlist">
        <ul>
          <li>Add ideas, sizes, things you love and things to avoid under <strong>Profile &amp; wishlist</strong>.</li>
          <li>Only the person who draws you sees it, and only after the draw. One wishlist works for all your groups.</li>
          <li>You can update it any time, even after the draw: your Secret Santa always sees the latest version.</li>
          <li>Add up to 5 <strong>shopping links</strong> from any shop (Amazon, Flipkart, your local store…) if you have something specific in mind.</li>
        </ul>
      </Topic>

      <Topic icon="🚫" title="Exclusions (before the draw)">
        <ul>
          <li>Organisers can stop certain people drawing each other: couples, people who share a desk, last year’s pairs.</li>
          <li>Open the group and use <strong>Set exclusions</strong> in the draw card. Choose “both ways” for couples.</li>
          <li>Set them <strong>before</strong> the draw. If the exclusions make a draw impossible, you’ll be told and nothing changes.</li>
        </ul>
      </Topic>

      <Topic icon="💝" title="Who you’d love as your Santa">
        <ul>
          <li>Before the draw, you can pick up to a third of the group as people you’d love to be your Secret Santa.</li>
          <li>It’s a gentle nudge, not a promise: the draw stays random, and those people only get a slightly better chance. Exclusions always win.</li>
          <li>Nobody sees your picks, not even the organiser. They’re deleted when the group closes.</li>
          <li>Two friends picking each other won’t simply swap gifts. One of them may draw the other, but never both, so there’s still a surprise.</li>
        </ul>
      </Topic>

      <Topic icon="🎲" title="Drawing names">
        <ul>
          <li>A draw needs at least 3 people taking part.</li>
          <li>Organisers either tap <strong>Draw names now</strong> or pick a date for it to happen automatically.</li>
          <li>Everyone is matched at random, and nobody draws themselves. Not even the organiser can see who has whom.</li>
          <li>Everyone gets an update in <strong>Updates</strong> when it’s done.</li>
        </ul>
      </Topic>

      <Topic icon="🎁" title="Gifts and the big reveal">
        <ul>
          <li>Open the group and tap to <strong>unwrap your match</strong>. Do it somewhere private!</li>
          <li>You’ll see their wishlist, the budget and the exchange date.</li>
          <li>Tick <strong>I’ve got the gift</strong> and <strong>I’ve handed it over</strong> as you go, and <strong>I received my gift</strong> when yours arrives. The group only sees counts, never who did what.</li>
          <li>Organisers can send a reminder to people who haven’t given yet, without seeing who they are.</li>
          <li>When everyone has their gift, or a week after the exchange date, the group closes and everyone sees who gifted whom.</li>
        </ul>
      </Topic>

      <Topic icon="💬" title="Messages with your Santa">
        <ul>
          <li>After the draw, open the group and use <strong>Messages</strong>. You have two conversations: one with the person you gift, and one with your own Secret Santa.</li>
          <li>The person you gift sees your messages as coming from “your Secret Santa”, never your name. Your Santa knows who you are, but you won’t learn who they are until the reveal.</li>
          <li>Use it for sizes, allergies, hints or a bit of festive mischief. Messages show up in <strong>Updates</strong> and as a dot on the group.</li>
          <li>Anything unkind can be reported, which hides it. Conversations are cleared if the draw is redone, become read-only when the group closes, and are deleted 30 days later.</li>
        </ul>
      </Topic>

      <Topic icon="💌" title="What you got and thank-you notes">
        <ul>
          <li>After you tap <strong>I received my gift</strong>, you can say what you got. Everyone in the group sees it in <strong>Gifts so far</strong>, in the order gifts arrived.</li>
          <li>Santas are named in that list only once the pairings are revealed.</li>
          <li>You can also <strong>thank your Secret Santa</strong>. Only they read it, and they get an update. You don’t need to know who they are.</li>
        </ul>
      </Topic>

      <Topic icon="🕵️" title="Guess your Santa">
        <ul>
          <li>After the draw, pick who you think is gifting you. Nobody sees your guess, and you can change it.</li>
          <li>Guessing closes once you can see the pairings. At the big reveal you find out if you were right, and the group sees who guessed correctly.</li>
          <li>It works best when matches stay secret until the end, which is now the default for new groups. In groups that show matches after unwrapping, guess before you unwrap.</li>
        </ul>
      </Topic>

      <Topic icon="🔁" title="Leaving and re-draws">
        <ul>
          <li>You can leave a group from the bottom of its page, before or after the draw.</li>
          <li>Leaving after the draw breaks the chain, so the organiser re-runs the draw and everyone gets a new match.</li>
          <li>Until the re-draw, the group takes new people again: share the link or accept requests to fill the gap, then re-draw.</li>
          <li>Organisers can also remove someone (the ⋯ next to their name), with the same effect.</li>
        </ul>
      </Topic>

      <Topic icon="🗑️" title="Cancelling or deleting a group">
        <ul>
          <li>Organisers find both at the bottom of <strong>Organiser tools</strong>.</li>
          <li><strong>Cancel</strong> stops the exchange. The group stays visible to members, marked as cancelled.</li>
          <li><strong>Delete</strong> removes the group, its members and pairings for everyone, for good. Members get an update.</li>
          <li>If the last member leaves, the group is cancelled automatically.</li>
        </ul>
      </Topic>

      <Topic icon="🔒" title="Privacy">
        <ul>
          <li>Your wishlist is only shown to your Secret Santa. Pairings are never shown to organisers.</li>
          <li>Your email address isn’t stored, only a scrambled fingerprint of it to recognise you next time.</li>
          <li>Delete your data any time at the bottom of <strong>Profile &amp; wishlist</strong>, or download or delete it under <strong>Devices &amp; privacy</strong>.</li>
          <li>Read the full <Link to="/privacy">privacy notice</Link>.</li>
        </ul>
      </Topic>

      <p className="muted">Still stuck? Ask your group’s organiser, or whoever runs Secret Santa{org}.</p>
    </div>
  );
}

function Topic({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <details className="help-topic" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && track('help_topic_opened', { topic: title })}>
      <summary><span aria-hidden><Emoji e={icon} /></span> {title}</summary>
      <div className="help-body">{children}</div>
    </details>
  );
}
