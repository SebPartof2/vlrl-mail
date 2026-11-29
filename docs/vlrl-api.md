# VLRL Mail API for the core system

This is the reference for the VLRL core system's integration with VLRL Mail. The core system is the source of truth for staff: it creates a mail account when someone joins staff, links it to their Discord account, manages their extra addresses (aliases), and suspends the account when they leave. Staff then sign in to VLRL Mail with **Sign in with Discord** (see [Discord sign-in](discord-login.md)).

Everything here is server-to-server. Never call these endpoints from a browser or a Discord bot command that users can see; the API key can create and suspend accounts.

## Contents

- [Setup](#setup)
- [Conventions](#conventions)
- [Staff lifecycle recipes](#staff-lifecycle-recipes)
- [Accounts](#accounts)
- [Aliases](#aliases)
- [Mailboxes](#mailboxes)
- [Errors](#errors)
- [Example client (TypeScript)](#example-client-typescript)

## Setup

### API key

The primary admin creates one key in **Admin → API keys** with these scopes:

| Scope | Needed for |
| --- | --- |
| `accounts` | Creating, reading, suspending and relinking accounts |
| `mailboxes` | Reading mailboxes and managing aliases |

Do not add `domains` (it can add and reconfigure mail domains) or `storage`. Store the key as a secret in the core system; it is shown once. Send it on every request:

```http
Authorization: Bearer <api key>
```

The key acts as the admin who created it. It can only see and change accounts that admin (or this key) created, plus that admin's own account. If the admin loses the admin role, the key stops working.

### Domain id

Account and alias calls take a `domainId` (`dom_…`), not a hostname. It never changes, so look it up once and keep it in the core system's configuration. The admin pages do not show it; read it with the same key:

```http
GET /api/v1/mailboxes
```

Every mailbox in the response carries `domainId` and `hostname`. Take the `domainId` of any mailbox on the league domain, for example the primary admin's own mailbox created during setup. (`GET /api/v1/domains` also lists domains, but needs the `domains` scope, which this key should not have.)

### Base URL

All paths below are relative to the mail site, for example `https://mail.vlrl.example/api/v1/accounts`.

## Conventions

- Request and response bodies are JSON. Send `Content-Type: application/json`.
- **Discord ids are strings.** A Discord user id (snowflake) is 17 to 20 digits and does not fit in a JavaScript number without losing precision: always send and store it as a string.
- Ids returned by VLRL Mail look like `usr_…` (account), `mbx_…` (mailbox), `als_…` (alias). Store the account id and mailbox id next to the staff member in the core system.
- Times are ISO 8601 strings in UTC.
- Usernames and alias local parts allow `a-z A-Z 0-9 . _ % + -`, up to 64 characters, and are stored lower-case. Addresses that differ only by dots or a `+tag` count as the same address.

## Staff lifecycle recipes

### Someone joins staff

```http
POST /api/v1/accounts
{
  "username": "jsmith",
  "domainId": "dom_…",
  "discordId": "123456789012345678",
  "useAllDomains": false
}
```

Store `account.id` and `account.mailboxId` from the `201` response. The person can sign in with Discord straight away. Their address is `jsmith@<domain>`. Omitting `password` makes the account Discord-only.

Give them extra addresses (for example a role address) with [`POST /api/v1/mailboxes/{mailboxId}/aliases`](#create-an-alias).

### Find someone's account by Discord id

```http
GET /api/v1/accounts?discordId=123456789012345678
```

Returns `{ "accounts": [ … ] }` with zero or one entry.

### Suspend someone

Read the account, then send it back with `"disabled": true` (`PATCH` needs the full set of fields, see [Update an account](#update-an-account)):

```http
PATCH /api/v1/accounts/usr_…
{ "name": "jsmith", "role": "user", "disabled": true, "canManageMailboxes": false }
```

What suspension does:

- Every request from the account is refused from that moment: open browser sessions, Discord sign-in, app passwords (phone and desktop mail apps) and any API keys the person made.
- **Mail keeps arriving** and is kept in their mailbox, including mail to their aliases. Nothing is deleted.
- Reinstating (`"disabled": false`) restores access to everything as it was.

To also stop mail to a role address while someone is suspended, pause that alias with [`PATCH … {"enabled": false}`](#update-an-alias).

### Someone leaves staff for good

Suspend the account as above. Then remove the aliases they should no longer hold ([`DELETE`](#delete-an-alias)) so the addresses can be given to someone else. There is no delete-account endpoint in the API; an admin can delete an account in **Admin → Accounts** when its mail is no longer needed.

### Someone's Discord account changes

```http
PATCH /api/v1/accounts/usr_…
{ "name": "jsmith", "role": "user", "disabled": false, "canManageMailboxes": false, "discordId": "987654321098765432" }
```

Changing (or removing, with `"discordId": null`) the link signs the account out everywhere, so whoever held the old Discord account loses access immediately.

### Hand a role address to someone else

Delete the alias from the old holder's mailbox, then create it on the new holder's mailbox. The address is free as soon as the delete succeeds.

## Accounts

Scope: `accounts`.

### List accounts

```http
GET /api/v1/accounts
GET /api/v1/accounts?discordId=123456789012345678
```

`200`:

```json
{
  "accounts": [
    {
      "id": "usr_…",
      "email": "jsmith@vlrl.example",
      "name": "jsmith",
      "role": "user",
      "isPrimaryAdmin": false,
      "disabled": false,
      "hasAvatar": false,
      "canManageMailboxes": false,
      "canManageDomains": false,
      "canManageUsers": false,
      "calendarEnabled": true,
      "driveEnabled": false,
      "createdAt": "2026-11-29T12:00:00.000Z",
      "lastSignInAt": "2026-11-29T12:05:00.000Z",
      "deletedAt": null,
      "resetEmail": null,
      "discordId": "123456789012345678"
    }
  ]
}
```

### Get an account

```http
GET /api/v1/accounts/{accountId}
```

`200`:

```json
{
  "account": {
    "id": "usr_…",
    "email": "jsmith@vlrl.example",
    "name": "jsmith",
    "role": "user",
    "disabled": false,
    "canManageMailboxes": false,
    "calendarEnabled": true,
    "driveEnabled": false,
    "forwardingEmail": null,
    "hasAvatar": false,
    "discordId": "123456789012345678"
  }
}
```

### Create an account

```http
POST /api/v1/accounts
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `username` | string | yes | The part before `@`; becomes the address and the display name |
| `domainId` | string | yes | See [Domain id](#domain-id) |
| `discordId` | string | one of `discordId` / `password` | Links the account for Discord sign-in |
| `password` | string, 8 to 128 chars | one of `discordId` / `password` | Leave out for a Discord-only account |
| `useAllDomains` | boolean | no, **defaults to `true`** | Send `false`. `true` also gives them `username@` on every other active domain, now and in future |
| `aliases` | array of `{ domainId, localPart }` | no | Extra addresses created together with the account |
| `role` | `"user"` or `"admin"` | no, defaults to `"user"` | Only the primary admin's key may create admins; keep staff as `"user"` |

`201`: `{ "account": { …same fields as in the list…, "mailboxId": "mbx_…", "discordId": "…" } }`

New accounts start with **Drive turned off**; send `"driveEnabled": true` in an [account update](#update-an-account) to give someone Drive.

Creation is all-or-nothing: if any address is taken or the Cloudflare mail routing cannot be set up, nothing is created.

| Status | `code` | Meaning |
| --- | --- | --- |
| `400` | | Invalid body (see [Errors](#errors)); also when neither `password` nor `discordId` is given |
| `404` | | Domain not found |
| `409` | `discord_id_taken` | The Discord id is already linked to another account |
| `409` | | `Email already registered`, or an address is already a mailbox or alias |
| `502` | | Cloudflare routing failed; nothing was created, retry |
| `503` | `migration_required` | The Discord-link database update has not been applied yet (an admin clicks **Update database**) |

### Update an account

```http
PATCH /api/v1/accounts/{accountId}
```

`name`, `role`, `disabled` and `canManageMailboxes` are **required on every PATCH** (the endpoint replaces them). Get the account first and send its current values back with your change. Other fields are optional and left alone when omitted.

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string, 1 to 100 chars | Required. Display name |
| `role` | `"user"` or `"admin"` | Required |
| `disabled` | boolean | Required. `true` suspends the account ([what that does](#suspend-someone)) |
| `canManageMailboxes` | boolean | Required. Keep `false` for staff |
| `discordId` | string or `null` | Relink or unlink; a change signs the account out everywhere |
| `calendarEnabled`, `driveEnabled` | boolean | Hide or show those apps for the account. Drive is off for new accounts |
| `forwardingEmail` | string or `null` | Forward a copy of their mail to an outside address |
| `password` | string | Sets a password and signs them out everywhere |

`200`: `{ "ok": true }`

| Status | `code` | Meaning |
| --- | --- | --- |
| `400` | | Invalid body, including a malformed `discordId` |
| `403` | | The key may not manage this account (for example another admin) |
| `404` | | Account not found, or not managed by this key |
| `409` | `discord_id_taken` | The Discord id is linked to another account; nothing was changed |
| `503` | `migration_required` | Discord links are not available until **Update database** is applied |

## Aliases

Scope: `mailboxes`. An alias is an extra address delivered to the same mailbox, which the person can also send from. `{mailboxId}` is the `mailboxId` returned when the account was created (or found with [`GET /api/v1/mailboxes`](#list-mailboxes)).

Alias object:

```json
{
  "id": "als_…",
  "address": "stewards@vlrl.example",
  "localPart": "stewards",
  "domainId": "dom_…",
  "hostname": "vlrl.example",
  "label": "Race Control",
  "enabled": true,
  "masked": false,
  "createdAt": "2026-11-29T12:00:00.000Z"
}
```

`label`, when set, is the display name used when the person sends from that address (for example `Race Control <stewards@vlrl.example>`).

### List aliases

```http
GET /api/v1/mailboxes/{mailboxId}/aliases
```

`200`: `{ "aliases": [ …alias objects… ] }`

### Create an alias

```http
POST /api/v1/mailboxes/{mailboxId}/aliases
{ "domainId": "dom_…", "localPart": "stewards", "label": "Race Control" }
```

| Field | Type | Notes |
| --- | --- | --- |
| `domainId` | string | Required. Must be an active domain |
| `localPart` | string | Required unless `generate` is `true` |
| `label` | string, up to 100 chars | Optional sender display name |
| `generate` | boolean | `true` creates a random address (for example `k7m2p9xq4t@…`) instead of `localPart` |

`201`: `{ "alias": { … }, "aliases": [ …all aliases of the mailbox… ] }`

| Status | `code` | Meaning |
| --- | --- | --- |
| `400` | | Invalid body |
| `404` | | Mailbox not found or not managed by this key |
| `404` | `domain_not_found` | Domain not found or not active |
| `409` | `address_taken` | A mailbox or alias already uses the address (including dot and `+tag` variants) |
| `409` | `address_reserved` | The address is reserved for DMARC reports |
| `502` | `routing_failed` | Cloudflare routing failed; the alias was not created, retry |

### Update an alias

```http
PATCH /api/v1/mailboxes/{mailboxId}/aliases/{aliasId}
{ "enabled": false }
```

| Field | Type | Notes |
| --- | --- | --- |
| `label` | string or `null` | Change or clear the sender display name |
| `enabled` | boolean | `false` stops mail to the address (it is rejected) and removes it from the person's "send as" list, but keeps the address reserved. `true` turns it back on |

At least one field is required. `200`: `{ "alias": { … }, "aliases": [ … ] }`. A `502` with `routing_failed` when turning an alias back on means it is still off; retry.

### Delete an alias

```http
DELETE /api/v1/mailboxes/{mailboxId}/aliases/{aliasId}
```

`200`: `{ "ok": true, "aliases": [ …remaining aliases… ] }`. The address becomes free for anyone. Mail already delivered through it stays in the mailbox. `502` with `routing_failed` means nothing was deleted; retry.

## Mailboxes

Scope: `mailboxes`. Each account gets one mailbox when it is created. You only need these endpoints to find a mailbox id or to change its settings.

### List mailboxes

```http
GET /api/v1/mailboxes
```

`200`: `{ "mailboxes": [ { "id": "mbx_…", "userId": "usr_…", "domainId": "dom_…", "localPart": "jsmith", "hostname": "vlrl.example", "displayName": "jsmith", "type": "personal", "disabled": false, "createdAt": "…" } ] }`

Match `userId` to the account id to find someone's mailbox.

### Get a mailbox

```http
GET /api/v1/mailboxes/{mailboxId}
```

### Update a mailbox

```http
PATCH /api/v1/mailboxes/{mailboxId}
{ "displayName": "John Smith" }
```

Optional fields: `displayName` (the name on sent mail), `signature`, `autoReplyEnabled`, `autoReplySubject`, `autoReplyBody`, `useAllDomains`. `200`: `{ "ok": true }`.

Do not call `DELETE /api/v1/mailboxes/{mailboxId}` for staff: it deletes the mailbox and all its mail. Suspend the account instead.

## Errors

Failures return a non-2xx status and a JSON body with `error`. For invalid input (`400`) `error` is an object describing the problem fields:

```json
{ "error": { "formErrors": [], "fieldErrors": { "discordId": ["Enter a Discord user id (17 to 20 digits)"] } } }
```

Otherwise `error` is a message for logs, and `code`, when present, is the stable value to branch on:

| `code` | Status | Meaning | What to do |
| --- | --- | --- | --- |
| `discord_id_taken` | 409 | The Discord id is linked to another account | Find that account with `?discordId=` and resolve the duplicate |
| `address_taken` | 409 | The alias address is in use | Pick another address, or delete it from its current holder first |
| `address_reserved` | 409 | Reserved for DMARC reports | Pick another address |
| `domain_not_found` | 404 | Domain missing or not active | Check the configured `domainId` |
| `routing_failed` | 502 | Cloudflare did not accept the routing change; nothing changed | Retry with backoff |
| `migration_required` | 503 | VLRL Mail needs **Update database** | Ask a VLRL Mail admin; retry later |

| Status | Meaning |
| --- | --- |
| `401` | Missing, wrong or revoked key, or the key lacks the scope |
| `404` | Not found, or not managed by this key (the API does not reveal which) |
| `502` | A Cloudflare call failed; safe to retry |

Requests are not idempotent by key. Before retrying a create after a timeout, check whether it succeeded (`GET /api/v1/accounts?discordId=…`, or list the mailbox's aliases); a retried create that already succeeded answers `409`.

## Example client (TypeScript)

```ts
const BASE = process.env.VLRL_MAIL_URL!; // e.g. https://mail.vlrl.example
const KEY = process.env.VLRL_MAIL_API_KEY!;
const DOMAIN_ID = process.env.VLRL_MAIL_DOMAIN_ID!;

class VlrlMailError extends Error {
	constructor(readonly status: number, readonly code: string | undefined, readonly body: unknown) {
		super(`VLRL Mail ${status}${code ? ` ${code}` : ""}`);
	}
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
	const response = await fetch(`${BASE}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await response.json().catch(() => null);
	if (!response.ok) throw new VlrlMailError(response.status, data?.code, data);
	return data as T;
}

export async function onboard(username: string, discordId: string) {
	const { account } = await call<{ account: { id: string; mailboxId: string } }>("POST", "/api/v1/accounts", {
		username, domainId: DOMAIN_ID, discordId, useAllDomains: false,
	});
	return account; // store account.id and account.mailboxId
}

export async function findByDiscordId(discordId: string) {
	const { accounts } = await call<{ accounts: { id: string; disabled: boolean }[] }>("GET", `/api/v1/accounts?discordId=${discordId}`);
	return accounts[0] ?? null;
}

async function patchAccount(accountId: string, change: Record<string, unknown>) {
	const { account } = await call<{ account: { name: string; role: string; disabled: boolean; canManageMailboxes: boolean } }>("GET", `/api/v1/accounts/${accountId}`);
	const { name, role, disabled, canManageMailboxes } = account;
	await call("PATCH", `/api/v1/accounts/${accountId}`, { name, role, disabled, canManageMailboxes, ...change });
}

export const suspend = (accountId: string) => patchAccount(accountId, { disabled: true });
export const reinstate = (accountId: string) => patchAccount(accountId, { disabled: false });
export const relinkDiscord = (accountId: string, discordId: string | null) => patchAccount(accountId, { discordId });

export const addAlias = (mailboxId: string, localPart: string, label?: string) =>
	call<{ alias: { id: string; address: string } }>("POST", `/api/v1/mailboxes/${mailboxId}/aliases`, { domainId: DOMAIN_ID, localPart, label });
export const setAliasEnabled = (mailboxId: string, aliasId: string, enabled: boolean) =>
	call("PATCH", `/api/v1/mailboxes/${mailboxId}/aliases/${aliasId}`, { enabled });
export const removeAlias = (mailboxId: string, aliasId: string) =>
	call("DELETE", `/api/v1/mailboxes/${mailboxId}/aliases/${aliasId}`);
export const listAliases = (mailboxId: string) =>
	call<{ aliases: { id: string; address: string; enabled: boolean }[] }>("GET", `/api/v1/mailboxes/${mailboxId}/aliases`);
```
