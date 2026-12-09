# 🎁 Secret Santa

An internal, company-only Secret Santa app. Colleagues sign in with their work Google account, create or join groups, get matched through a private draw, swap gifts, and see the whole company's progress on a public dashboard, without anyone seeing who is gifting whom.

- **Front end:** React + TypeScript + Vite, a static site on **GitHub Pages** (hash routing, so invite links and refreshes just work).
- **Back end:** **Supabase** free plan. Postgres holds all data and logic. Small Edge Functions verify Google sign-in and handle admin lookups (plus optional email codes and invites).
- **Privacy:** no email addresses are stored, the draw runs only on the server, and pairings are locked down in the database.
- **Analytics:** built in from day one, pseudonymous, opt-out-able, with a private funnel/retention view for the builder.

## What's in Phase 1

| Area | What works |
| --- | --- |
| Sign-in | Sign in with Google, Workspace accounts on your domain only · year-long sessions renewed on every visit · many devices at once · "your devices" with sign-out one or everywhere |
| Groups | Create/edit with budget, exchange date, optional draw date, sign-up deadline and size cap · co-organisers · organiser can sit out the draw · cancel |
| Invites | Shareable link (regenerate or turn off) · optional email invites (single-use, addresses never stored) · "open to everyone" groups joinable from the dashboard · join confirmation screen |
| The draw | Server-side, crypto-random, uniform single loop with exclusions (couples, managers, last year), falls back to smaller loops only when needed · atomic · automatic on the draw date · re-draw when someone leaves after the draw |
| After the draw | Gift-box reveal · recipient's wishlist, dislikes, allergies and delivery details · mark bought/given/received · organiser nudges (they never see who) |
| Completion | Auto-completes when every gift is received (or 7 days after the exchange) · confetti · full "who gifted whom" for members only · 1–5 satisfaction pulse |
| Company dashboard | Groups, sizes, stages and progress counts · filters and search · participation by team · fastest to finish. Never names. |
| Privacy | Plain-language notice and analytics opt-out at first sign-in · download my data · delete my data (with re-draw handling) |
| Admin | Product analytics (season goals vs targets, funnel, DAU, drop-off, channels, devices) · deactivate leavers · revoke sessions · hide groups |

## How it fits together

```
 Browser (GitHub Pages)                         Supabase
 ┌────────────────────┐   POST /functions/v1   ┌───────────────────────────────┐
 │ React app          │ ─────────────────────► │ Edge Functions (Deno)         │
 │  · session token   │   Google sign-in,      │  · verify Google ID tokens    │
 │    in localStorage │   admin lookups        │  · hold the email pepper,     │
 │                    │                        │    hash emails                │
 │                    │   POST /rest/v1/rpc    │            │ service key       │
 │                    │ ─────────────────────► │ Postgres   ▼                  │
 └────────────────────┘   anon key + token     │  public.*  API functions      │
                                               │  app.*     private tables     │
                                               │            (RLS deny-all)     │
                                               └───────────────────────────────┘
 Sign-in: browser ──► accounts.google.com ──► back with a signed ID token ──► auth-google
```

Every request carries the user's opaque session token; each database function resolves the caller and enforces access itself. The tables live in a private schema the API cannot reach at all. See [docs/DECISIONS.md](docs/DECISIONS.md) for why.

## Run it locally (no Supabase account needed)

Needs Node 22+, Postgres 15+ and [Deno](https://deno.com).

```bash
npm install
```

```bash
cp .env.example .env.local   # then set the values printed by the next command
```

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/secret_santa_local node scripts/local-stack.mjs
```

```bash
npm run dev
```

Open http://localhost:5173 and sign in. The local stack serves a stand-in Google page where you type any `@example.com` address (tick "personal account" to see the Workspace check refuse it). `admin@example.com` is a platform admin.

## Tests

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

- `tests/db/draw.test.ts`: the matching engine. It checks validity, exclusions, fallbacks, impossible cases, atomicity, scheduling, and a statistical check that every valid loop is equally likely.
- `tests/db/permissions.test.ts`: proves nobody can read what they shouldn't. That covers direct table access, service-only functions, other people's pairings, the organiser's view, the dashboard and analytics contents.
- `tests/db/lifecycle.test.ts`: sign-in (Google nonce replay, codes), devices, invites, capacity, gifts, nudges, completion, deletion, export and opt-out.
- `tests/db/redraw.test.ts`: leaving or being removed after the draw, joining while a re-draw is pending, deleting groups, the wishlist flag, and the one-call `group_do` (including that it only runs listed actions with safely quoted arguments).
- `tests/db/requests.test.ts`: asking to join from the company page and organiser approval, countries, avatar styles, setting the draw date, and the scheduler's failed-draw and expiry handling.
- `tests/unit/logic.test.ts`: email normalisation, domain checks, hashing, codes, tokens, and Google ID token verification (forged, expired, wrong audience, replay nonce, personal accounts).
- `tests/e2e/flow.mjs`: a full browser walkthrough with four people against the local stack (needs Playwright).

## Repository layout

```
web/                  front end (Vite root)
supabase/migrations/  database schema, access rules and functions, as code
supabase/functions/   Edge Functions (Deno)
tests/                db, unit and e2e tests
scripts/local-stack.mjs  local backend for development
.github/workflows/    CI + Pages deploy, keep-alive, backups, backend deploy
docs/                 setup, decisions, operations, launch, product
```

## Docs

- [Setup: from zero to a working dev deployment](docs/SETUP.md)
- [Decision log](docs/DECISIONS.md)
- [Operations: keep-alive, backups, restore, admin tasks](docs/OPERATIONS.md)
- [Launch: moving to the company, pilot, comms](docs/LAUNCH.md)
- [Product brief, metrics and analytics plan](docs/PRODUCT.md)
