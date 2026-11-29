# Discord sign-in (VLRL)

Staff sign in to VLRL Mail with Discord. The VLRL core system decides who gets an account: it creates each account through the admin API with the person's Discord user id, and disables it when they leave. The mail app checks only one thing at sign-in: that the Discord account belongs to an enabled mail account. Discord server membership, roles and two-factor checks are the core system's job.

## How it works

1. The sign-in page shows **Sign in with Discord** when `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` are set.
2. `GET /api/auth/discord` sends the browser to Discord, asking only for the `identify` scope, with a one-time state in a short-lived cookie.
3. Discord returns to `GET /api/auth/discord/callback`. The app checks the state, trades the code for the user's Discord id, and looks up the account linked to that id in `user_discord_links`.
4. An enabled, not-deleted account gets a normal session (the same as a password sign-in, recorded in the activity log). It lands on `/discord-complete`, which fetches the new session's token once (`POST /api/auth/discord/session`, same-origin, only with the short-lived marker cookie the callback sets) and stores it like a password sign-in does, then opens `/inbox`. The web client sends its stored token ahead of the cookie, so without that step a second account added through Discord would keep acting as the first. Anything else returns to `/login?discord=<reason>` with a message: `not_linked`, `account_disabled`, `cancelled`, `failed`, `rate_limited` or `not_configured`.

Discord sign-in does not ask for the app's own second step (authenticator code or passkey). Password sign-in still works for accounts that have a password, such as the primary admin, which is the way in if Discord is unavailable.

## Set up

1. At <https://discord.com/developers/applications>, create an application (or reuse the core system's). Under **OAuth2**, copy the client id and reset/copy the client secret.
2. Add the redirect URI exactly: `https://<your mail host>/api/auth/discord/callback`.
3. Give the Worker the credentials:
   ```bash
   npx wrangler secret put DISCORD_CLIENT_ID
   npx wrangler secret put DISCORD_CLIENT_SECRET
   ```
   Set `APP_URL` to the public origin (for example `https://mail.vlrl.example`) so the redirect URI always matches. On Workers it falls back to the request's origin; the self-hosted and Vercel runtimes require `APP_URL`.
4. Deploy, then apply the pending database migration (`0103_discord_links`, PostgreSQL/MySQL `0027_discord_links`, which adds the `user_discord_links` table) from **Admin** > overview, or `npm run db:migrate:remote`.

## Core system integration

The full reference for the core system, including aliases and error codes, is [VLRL Mail API](vlrl-api.md).

Create an admin API key (**Admin > API keys**) with the `accounts` scope, then:

| When | Call |
| --- | --- |
| Someone joins staff | `POST /api/v1/accounts` with `{ "username": "jsmith", "domainId": "<domain id>", "discordId": "<discord user id>" }` |
| Their Discord account changes | `PATCH /api/v1/accounts/<id>` with `"discordId": "<new id>"` (signs them out everywhere) |
| They leave | `PATCH /api/v1/accounts/<id>` with `"disabled": true` (signs them out; mail is kept) |
| Look one up | `GET /api/v1/accounts` lists accounts with their `discordId` |

`PATCH` takes the full set of required fields (`name`, `role`, `disabled`, `canManageMailboxes`), so read the account first and send it back with your change. A Discord id is a 17 to 20 digit string; send it as a string, since it does not fit in a JavaScript number. Each id links to at most one account.
