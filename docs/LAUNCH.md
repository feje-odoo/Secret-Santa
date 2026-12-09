# Launch plan: from build to colleagues

Production runs on your own GitHub and Supabase accounts (a personal side project, so GitHub Pages is fine). Sign-in uses people's company Google Workspace accounts, so no email is sent and there is no deliverability to worry about. Because nothing is hardcoded, everything below is configuration, not code.

## 1. Worth a heads-up to IT (optional)

Pasteable summary:

> I've built a small internal Secret Santa app. Front end on GitHub Pages, data in a Supabase (Postgres) project in **[region]**. Sign-in is "Sign in with Google" with company Workspace accounts (basic profile only: name and email, no access to mail, calendar or files). We store **no email addresses**: only a keyed one-way hash to recognise returning people, plus the display name they choose. No third-party scripts, trackers or cookies; usage analytics are anonymous and stored in our own database, with an opt-out. People can download or delete all their data in the app. Code and data-handling notes: [repo link].

Questions:

1. **Third-party app access**: does our Workspace allow staff to use "Sign in with Google" on outside apps? If it's restricted, please trust this app's OAuth Client ID [client ID] in the Admin console (API controls).
2. **Data region and retention**: is [region] acceptable? Any retention requirement beyond "delete after the season if asked"?
3. **Privacy notice**: does the in-app Privacy page need review by legal/HR? Who is the privacy contact (`VITE_PRIVACY_CONTACT`)?
4. **Leavers**: is deactivation by an app admin enough, or do they want a periodic check?

## 2. Set up production

1. Follow [SETUP.md](SETUP.md). That *is* the production setup: one Supabase project, one Google client, the Pages site.
2. Test changes locally with the local stack (README) before pushing to `main`. A second Supabase project for staging is optional; if you make one, give it its own `EMAIL_HASH_PEPPER`.
3. Custom domain (optional): add it in **Pages settings**, then add it to Google's redirect URIs and to `APP_URL`.
4. Smoke test with two real colleagues.

## 3. Pilot (1–2 weeks before the season)

- **Who**: one or two teams, 20–40 people, with a friendly organiser each.
- **Watch**: sign-in problems ("access blocked", wrong account picked), activation, invite conversion, any draw failures, support questions.
- **Ask**: the in-app pulse plus a 5-minute chat with each organiser.
- **Exit criteria**: everyone in the pilot could sign in first time; no privacy surprises; organisers could set up a group without help.

## 4. Announcement

Short message for Slack/Teams/newsletter:

> 🎁 **Secret Santa, sorted.** Start a gift exchange for your team in two minutes: set a budget and date, share a link, and the app draws names fairly and secretly. Nobody (not even the organiser) can see who has whom. Add a wishlist so your Santa gets it right.
>
> Sign in with your work Google account: **[link]**
>
> It's an internal side project: no ads, no trackers, and we never store your email address. Questions → [contact].

## 5. FAQ (for the announcement or the intranet)

**Who can see who I'm buying for?** Your organiser picks one of two options before the draw, and the invite page shows which: either everyone in the group sees the full list once they've unwrapped their own match, or it stays secret until the exchange closes. Organisers get no special view, and nobody outside the group ever sees pairings.

**Do I have to sign in every time?** No: once signed in, a device stays signed in for about a year.

**It says to use my company account.** You picked a personal Google account. Tap "Sign in with Google" again and choose your work one.

**Can I be in more than one group?** Yes.

**Someone dropped out after the draw.** The organiser will see a prompt to re-draw.

**Can the app see my Google account?** No. Google only confirms your work email and name. No password, mailbox, calendar or files.

**What do you store about me?** A scrambled version of your email (we can't turn it back), the name and wishlist you enter, your groups and gift progress, and anonymous usage counts you can switch off. **Settings → Download my data** shows all of it.

**How do I delete everything?** **Profile → Delete my data** (also under **Settings**). It's immediate and includes analytics.

**Do I get emails?** No. Everything is shown in the app, under Updates.

## 6. After the season

- Read the metrics (see [PRODUCT.md](PRODUCT.md)) and write the retro.
- Leave the app up or pause it; the keep-alive can be disabled in Actions.
- Optionally, run **Admin → Accounts** clean-up or announce a data clear-out date.
