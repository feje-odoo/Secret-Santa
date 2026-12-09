# Operations runbook

Everything here is doable from a browser (GitHub and Supabase dashboards) plus, for restores, a terminal with `psql`.

## Scheduled jobs

| Job | When | What | If it fails |
| --- | --- | --- | --- |
| **Keep-alive** (`keepalive.yml`) | Daily 05:17 UTC | Calls `ping()`. Keeps the free project awake and runs the scheduler: automatic draws due today, auto-close 7 days after the exchange, deleting expired codes / sessions / rate-limit rows. | Project may pause after 7 idle days. Restore it in the Supabase dashboard (**Restore project**), then re-run the job. Draws that were due run on the next pass. |
| **Backup** (`backup.yml`) | Sundays 02:43 UTC | Encrypted data-only dump of the `app` schema, kept 30 days as a workflow artifact. | Check `SUPABASE_DB_URL` is the **Session pooler** string and the DB password hasn't changed. |
| **CI and deploy** (`ci-deploy.yml`) | Every push / PR | Type-check, unit + database tests, `npm audit`, build; deploys to Pages on `main`. | Read the failing step; tests run against a throwaway Postgres. |
| **Deploy backend** (`supabase-deploy.yml`) | Manual | `db push` + `functions deploy`. Type the project ref to confirm. | Fails at "Link project" or with `403`: the `SUPABASE_ACCESS_TOKEN` has expired or lacks a permission; make a new one (SETUP.md step 4) and update the secret. Otherwise migrations are transactional per file; fix forward with a new migration. |

GitHub disables scheduled workflows in a repo with no activity for 60 days. If that happens, re-enable them from the Actions tab.

## Admin tasks

Admins are the addresses in the `ADMIN_EMAILS` secret (applied at each sign-in). The **Admin** page in the app covers:

- **Analytics**: funnel, activation, 7-day return, DAU, devices, satisfaction. All pseudonymous.
- **Groups**: list with status and sizes; hide a group from listings (e.g. a test group).
- **Accounts**: look up by email address (the Edge Function hashes it to find the account; the address itself is never stored), then:
  - **Sign out all devices**: revokes every session for that person.
  - **Deactivate (leaver)** / reactivate: deactivated people can't sign in; their data stays.
  - **Delete data**: the same full deletion the person can do themselves.

Every admin action is written to `app.audit_log` (actor, action, target ID; no personal data).

## Common requests

| Request | Do this |
| --- | --- |
| "Google won't let me in." | "Use your company Workspace account" means they picked a personal Google account: use the account chooser to switch. "Access blocked" means the Workspace admin restricts outside apps (see SETUP.md step 2). `redirect_uri_mismatch` means the site address in Google Cloud doesn't match exactly. |
| "I lost my phone." | They can sign out other devices from **Settings → Your devices**, or an admin can **Sign out all devices**. |
| "Someone left after the draw." | The organiser sees a banner and can re-draw. Re-drawing replaces all pairings, so they should tell the group. |
| "Delete my data." | **Profile → Delete my data** or **Settings → Delete my data**, or an admin deletes the account. |
| "What do you store about me?" | **Settings → Download my data** exports everything linked to them. The Privacy page lists it in plain language. |
| Leaver / HR request | Admin → Accounts → Delete data (or Deactivate if they might return). |
| "Someone is sending me nasty messages." | They tap **Report** on the message, which hides it. Each report adds a `message_reported` line (group ID only, no text) to `app.audit_log`. If you need to act, the message text is in `app.messages` (`hidden_at` set): read it only with the reporter's consent, and deactivate the sender's account if needed. |

## Restore from backup

You need: the `.sql.gpg` artifact from the **Backup** run, `BACKUP_PASSPHRASE`, and the database connection string (Supabase → **Connect**).

Backups only contain data; the schema comes from migrations. Deletions made **after** the backup must be preserved, so save the current tombstones first.

1. Put the app in maintenance by unsetting `VITE_SUPABASE_URL` and redeploying, or just announce a short outage.
2. Decrypt:

```bash
gpg --batch --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" -d backup-YYYY-MM-DD.sql.gpg > restore.sql
```

3. Save current tombstones (if the database still exists):

```bash
psql "$DB_URL" -c "\copy app.deletion_tombstones to 'tombstones.csv' csv"
```

4. If restoring into a **new** project, apply migrations first (`npx supabase db push --remote=NEW_PROJECT_REF`). Then empty the data tables and load the dump in one transaction (you'll see harmless `truncate cascades` notices):

```bash
psql "$DB_URL" -1 -v ON_ERROR_STOP=1 -c "do \$\$ declare t text; begin for t in select tablename from pg_tables where schemaname='app' loop execute format('truncate app.%I cascade', t); end loop; end \$\$;" -f restore.sql
```

5. Put the saved tombstones back and re-apply them, so anyone who deleted their data after the backup stays deleted:

```bash
psql "$DB_URL" -c "create temp table t (like app.deletion_tombstones)" -c "\copy t from 'tombstones.csv' csv" -c "insert into app.deletion_tombstones select * from t on conflict do nothing" -c "select app.reapply_deletions()"
```

6. Everyone is signed out (sessions aren't backed up) and will sign in again normally.
7. `shred -u restore.sql tombstones.csv`.

This procedure was rehearsed against a local copy: restore, then a post-backup deletion re-applied.

## Moving to a new Supabase project

Same as a restore into a new project, plus: set the **same** `EMAIL_HASH_PEPPER` (or every account is orphaned), update `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` in Actions variables, and redeploy.

## Free-plan limits to watch

Check **Supabase → Reports** monthly during the season: database size (500 MB), egress, Edge Function invocations, and the email provider's daily cap. At ~100–300 users this app uses a tiny fraction of each; sign-in emails are the most likely limit to hit (on launch day).

## Security notes

- Rotate the Supabase **secret key** if it might have leaked (Supabase → API keys); the Edge Functions read it from the platform automatically. Nothing in the repo or front end uses it.
- The anon/publishable key is public by design; it can only call the `public` functions, which all check the session.
- `npm audit` runs in CI. Dependabot can be enabled in repo settings.
