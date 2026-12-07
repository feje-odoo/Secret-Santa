# Notes for Claude

Production is owned and run by the repo owner on personal accounts; they set it up from the browser by following docs/SETUP.md, without a terminal.

## When a change touches the backend

Changes under `supabase/` (migrations or Edge Functions) only reach production when the owner runs **Actions → Deploy backend** by hand. Whenever you push such a change, end your reply with a reminder that:

1. They need to run **Deploy backend** (type the project ref to confirm).
2. The `SUPABASE_ACCESS_TOKEN` GitHub secret it uses is a Supabase personal access token with an expiry date (about 30 days) and chosen permissions. If it has expired, or the run fails at "Link project" or with a `403` / missing permission, they must generate a new token with the choices in docs/SETUP.md step 4 and update the secret before running it again.

Website-only changes (`web/`) deploy automatically from `main` and need neither.
