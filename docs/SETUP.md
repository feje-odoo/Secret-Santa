# Setup guide: Supabase, Google sign-in and GitHub Pages

From zero to a live app, all in your web browser: no terminal and no local copy of the code. Claude pushes the code to GitHub, and GitHub does the rest. About 45 minutes, no credit card, no domain, no email service.

| Piece | Where | What it is |
| --- | --- | --- |
| **Supabase project** | supabase.com | The database and the small server functions |
| **Google sign-in client** | console.cloud.google.com | Lets colleagues sign in with their work Google account |
| **GitHub** | this repo | Holds the code, publishes the website, installs the backend |

## Before you start

- **Use personal accounts** (personal Gmail / personal GitHub) for Supabase, Google Cloud and GitHub. Your work account is only used to *sign in to the app* once it's live, and as the admin address in one setting.
- **Never add a payment card** anywhere. Without one nothing can bill you: Supabase's free plan restricts a project that goes over its limits instead of charging, and Google Cloud doesn't need billing for sign-in. Dismiss any "free trial" or "activate billing" offers.
- **Keep the GitHub repo public.** Free accounts only get Pages on public repos. The repo holds no secrets or company details; those go in the settings screens below.
- **Open your password manager.** Values to save are marked 🔐.

Throughout, `yourcompany.com` means your company's Google Workspace email domain.

---

## Step 1 · Create the Supabase project

1. Go to [supabase.com](https://supabase.com) → **Start your project** → sign in with your personal GitHub.
2. **New project**:
   - **Name**: `secret-santa`
   - **Database password**: click *Generate a password* → 🔐 save it.
   - **Region**: closest to your office.
   - **Security options** (may be collapsed):
     - Connections: choose **Data API + Connection string**. The app needs the Data API on: it's how the website talks to the database.
     - Data API schema: choose **public**, not a dedicated `api` schema.
     - If you're asked whether new tables should be exposed to the API automatically, or whether to enable row-level security automatically: either answer is fine. The app locks down its own tables regardless.
3. **Create new project**, wait a minute, then note:
   - **Project URL** (project home page or **Project Settings → Data API**), e.g. `https://abcdefghijk.supabase.co`. The `abcdefghijk` part is your **project ref**.
   - **Publishable key** (or legacy **anon** key): **Project Settings → API Keys**. This key is meant to be public.

> ⚠️ Never copy the **secret** / **service_role** key anywhere. The server functions receive it automatically.

Skip Supabase's own GitHub integration (**Project Settings → Integrations**). This repo installs the backend its own way (step 5).

## Step 2 · Create the Google sign-in client

Sign in to Google Cloud with your **personal** Gmail.

1. Open [console.cloud.google.com](https://console.cloud.google.com) → project picker (top bar) → **New project** → name it `secret-santa` → **Create**, and make sure it's selected.
2. Search the top bar for **Google Auth Platform** → **Get started**:
   - **App name**: `Secret Santa`.
   - **User support email**: your personal Gmail (the dropdown only offers the account you're signed in with). Google shows this address to people on its sign-in screen. If you'd rather colleagues not see your personal address, create a separate Gmail just for this (e.g. a "secret santa" one) and do this whole step signed in as that account.
   - **Audience**: **External**. ("Internal" would mean creating the project inside your company's Google organisation, which we're deliberately avoiding.)
   - **Contact information**: your personal Gmail. Only Google uses it, to contact you about the project.
   - Agree to the policy → **Create**.
3. **Branding** (left menu), fill in and **Save**:
   - **App logo**: leave empty. A logo makes Google review the app.
   - **Application home page**: `https://feje-odoo.github.io/Secret-Santa/`
   - **Application privacy policy link**: `https://feje-odoo.github.io/Secret-Santa/privacy.html`
   - **Terms of service link**: leave empty.
   - **Authorised domains** → **Add domain**: `feje-odoo.github.io` (all lowercase).
   - Developer contact email: your personal Gmail.
   The pages don't need to be live yet; they appear once the site is published in step 6.
4. **Audience** → **Publish app** → **Confirm**. Until you do, only listed test users can sign in. The app asks only for basic sign-in info (name and email), so Google doesn't need to review it.
5. **Clients** → **Create client**:
   - **Application type**: Web application. **Name**: `Secret Santa web`.
   - **Authorised redirect URIs** → **Add URI**: your site address, with the trailing slash. It will be `https://feje-odoo.github.io/Secret-Santa/` (step 6 confirms it; come back and fix it if it differs).
   - **Create** → copy the **Client ID** (ends in `.apps.googleusercontent.com`). You don't need the client secret.

## Step 3 · Server settings in Supabase

These are private settings for the server functions. They're typed into Supabase's dashboard and never go into the code.

1. **Make the email pepper**: in your password manager, generate a random password of **48+ characters** (letters and digits) → 🔐 save it as "Secret Santa email pepper". It's the key that scrambles email addresses. **Never change it later**: if it changes, everyone becomes a new user.
2. In Supabase: left sidebar **Edge Functions** → **Secrets** (sometimes under **Project Settings → Edge Functions**). Add each of these (**Name** → **Value**), then **Save**:

| Name | Value |
| --- | --- |
| `EMAIL_HASH_PEPPER` | The pepper from 1. |
| `ALLOWED_EMAIL_DOMAINS` | `yourcompany.com` (comma-separate several). Only company-managed Google Workspace accounts on these domains can sign in. |
| `ADMIN_EMAILS` | Your work email address. Gives you the Admin page. Stays private in Supabase. |
| `GOOGLE_CLIENT_ID` | The Client ID from step 2. |
| `APP_URL` | Your site address: `https://feje-odoo.github.io/Secret-Santa/` |

You can edit these any time; changes apply within a minute.

## Step 4 · Settings in GitHub

In the repo on github.com: **Settings → Secrets and variables → Actions**.

**Variables** tab → **New repository variable**, one at a time. These are public settings (they end up in the website, which is fine):

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Project URL (step 1) |
| `VITE_SUPABASE_ANON_KEY` | Publishable / anon key (step 1) |
| `VITE_ALLOWED_EMAIL_DOMAINS` | `yourcompany.com` (same as in step 3) |
| `VITE_GOOGLE_CLIENT_ID` | Client ID (step 2) |
| `SUPABASE_PROJECT_REF` | The project ref (step 1), e.g. `abcdefghijk` |
| optional `VITE_DEFAULT_CURRENCY` | e.g. `EUR`, `USD`, `GBP` (default `GBP`) |
| optional `VITE_PRIVACY_CONTACT` | Who to ask about privacy, e.g. your name |
| optional `VITE_ORG_NAME` / `VITE_ORG_PEOPLE` | Only if the welcome text should not say “Odoo” / “Odooers” (taken from the email domain) |

**Secrets** tab → **New repository secret**. These are private, and GitHub never shows them again:

| Name | Value |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase → your avatar → **Account preferences → Access Tokens** ([direct link](https://supabase.com/dashboard/account/tokens)) → **Generate new token**, name it `github-deploy`, make the choices below, then copy it. It can manage your Supabase project, so paste it **only** here. |
| `SUPABASE_DB_PASSWORD` | The database password from step 1. Forgot it? **Project Settings → Database → Reset database password**. |

> 🔑 **Choices when making the access token.** Supabase asks for these before it saves the token, and you can't change them afterwards (make a new token instead):
> - **Projects**: only your `secret-santa` project.
> - **Permissions** (leave **Preset** alone; click each section to open it):
>   - **Project**: everything **Read**.
>   - **Database**: everything **Read and write** (it installs the database changes).
>   - **Application services**: **Edge functions** **Read and write** (it uploads the server functions); everything else **Read**.
>   - **Infrastructure and delivery** and **Account and organization**: leave **No access**.
>
>   **Review access** stays greyed out until at least one permission is set. If a run later fails with a `403` or "missing permissions" error, the run's log names the permission that was missing: make a new token that includes it.
> - **Expiry**: about **30 days** covers setup and the season. Avoid "never". The token is only used by Deploy backend, so the website, sign-in, keep-alive and backups all keep working after it expires.

## Step 5 · Install the backend (one button)

The database layout and server functions live as code in this repo. The **Deploy backend** action copies them into your Supabase project. Think of it as "install/update the backend".

1. GitHub repo → **Actions** tab → **Deploy backend** (left list) → **Run workflow**.
2. In the box, type your project ref (e.g. `abcdefghijk`). This confirms which project you mean, so it can't hit the wrong one by accident.
3. **Run workflow**, then wait for the green tick (1–2 minutes). Click the run to see each step if it goes red.

Run it **once now**, and again whenever Claude tells you the database or server code changed. Website-only changes don't need it.

> ⏰ **Reminder for later changes:** the access token from step 4 expires. Before you run Deploy backend again, check its expiry under Supabase → **Account preferences → Access Tokens**. If it has expired (or the run fails at "Link project"), generate a new one with the same choices as in step 4, then paste it into GitHub → **Settings → Secrets and variables → Actions → `SUPABASE_ACCESS_TOKEN` → Update**, and run the workflow again.

## Step 6 · Publish the website

1. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. The website is built from the `main` branch. Ask Claude to publish to `main`.
3. **Actions → CI and deploy** runs automatically. When it's green, **Settings → Pages** shows the live address.
4. Check that address matches exactly, including the trailing `/`, in:
   - Google Cloud → **Clients** → your client → **Authorised redirect URIs** (step 2), and
   - the `APP_URL` secret in Supabase (step 3).

## Step 7 · Safety nets

The free Supabase plan pauses a project after a week without activity, and has no backups.

- **Keep-alive** (stops the pause; also runs automatic draws and auto-closing): already active. Run it once by hand to check: **Actions → Keep-alive → Run workflow**.
- **Weekly encrypted backups**: add two more **secrets** (step 4's Secrets tab), then run **Actions → Backup** once:
  - `SUPABASE_DB_URL`: Supabase → **Connect** (top bar) → **Session pooler** → copy the connection string and replace `[YOUR-PASSWORD]` with the database password. (Use the session pooler. The direct connection doesn't work from GitHub.)
  - `BACKUP_PASSPHRASE`: a new long random password → 🔐 save it, or the backups can't be opened.

## Step 8 · Smoke test

1. Open the site → **Sign in with Google** → pick your work account. You should land on "Let's get you set up" with your name filled in.
2. Try a personal Gmail account. It should be refused ("use your company Google Workspace account").
3. Create a group, open the invite link in a private window, sign in as a colleague (or a second work account) and join.
4. With three people in, draw names, unwrap, mark gifts, then look at **Company** and **Admin**.

## Your 🔐 list

- Supabase database password
- Email pepper (`EMAIL_HASH_PEPPER`): never change it
- Backup passphrase
- Your Supabase, Google Cloud and GitHub logins (your personal accounts own production)

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Google: **redirect_uri_mismatch** | The redirect URI in Google Cloud doesn't exactly match the site address (check `https`, the repo name and the trailing `/`). |
| Google: **Access blocked** / app not approved | Your company's Workspace admin restricts outside apps. They can allow this Client ID under **Admin console → Security → Access and data control → API controls**. |
| "Use your company Google Workspace account" | A personal Google account was picked, or `ALLOWED_EMAIL_DOMAINS` doesn't list the domain. |
| "This site is not allowed to call the API" | `APP_URL` in Supabase doesn't match the site address. |
| Site says "Almost there: backend not configured" | A `VITE_` variable is missing. Add it, then **Actions → CI and deploy → Run workflow**. |
| **Deploy backend** fails at "Link project" | Wrong `SUPABASE_PROJECT_REF`, expired `SUPABASE_ACCESS_TOKEN`, or wrong `SUPABASE_DB_PASSWORD`. |
| **Deploy backend** fails with `403` / "missing permissions" | The access token lacks a permission; the log names it. Make a new token that includes it (step 4) and update the secret. |
| Everything fails suddenly | Project paused: Supabase dashboard → **Restore project**, then run Keep-alive. |

<details>
<summary>Optional: email sign-in codes and email invites (needs a domain you own)</summary>

Off by default. If you later get a sending domain, verify it with [Resend](https://resend.com) or [Brevo](https://www.brevo.com), then add Supabase secrets `EMAIL_PROVIDER` (`resend` or `brevo`), `EMAIL_API_KEY` and `EMAIL_FROM` (e.g. `Secret Santa <santa@yourdomain.com>`), plus the GitHub variable `VITE_EMAIL_ENABLED=true`. Never set `EMAIL_PROVIDER=log` or `DEV_ECHO_CODES=true` on a real project: those are for local development only.
</details>

<details>
<summary>For developers: the same from a terminal</summary>

With a local clone: `npx supabase login`, `npx supabase link --project-ref REF`, `npx supabase db push --remote`, `npx supabase secrets set NAME=value …`, `npx supabase functions deploy`. (Supabase CLI 3; `db push` targets a local database unless you pass `--remote`.) Local development needs no accounts at all: see the README (`scripts/local-stack.mjs`).
</details>
