import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

// VLRL: the core system manages aliases through the admin API (`mailboxes` scope).
const noop = "async function(){}";
const { app, newDatabase } = await loadApp("vlrl-admin-aliases", `
	export { GET as listAliases, POST as createAlias } from "./src/app/api/v1/mailboxes/[id]/aliases/route.ts";
	export { PATCH as updateAlias, DELETE as deleteAlias } from "./src/app/api/v1/mailboxes/[id]/aliases/[aliasId]/route.ts";
	export { GET as listAccounts } from "./src/app/api/v1/accounts/route.ts";
`, { mocks: {
	"@/lib/api/admin-auth": "export async function authenticateAdminApiKey(){return globalThis.keyOwner?{userId:globalThis.keyOwner,user:{id:globalThis.keyOwner,role:'admin',isPrimaryAdmin:true}}:null} export async function canManageAdminAccounts(){return true} export async function canShareAdminMailboxes(){return true}",
	// Records Cloudflare Email Routing changes instead of calling Cloudflare.
	"@/lib/cloudflare-api": `
		export async function ensureEmailRoutingRuleToWorker(env, zoneId, address){ if (globalThis.failRouting) throw new Error("cloudflare down"); globalThis.routing.push(["ensure", address]); }
		export async function deleteEmailRoutingRuleForAddress(env, zoneId, address){ globalThis.routing.push(["delete", address]); }
		export const cfRequest = ${noop}, createSendingSubdomain = ${noop}, deleteSendingSubdomain = ${noop}, disableEmailRouting = ${noop},
			enableEmailRouting = ${noop}, findZoneByHostname = ${noop}, getZone = ${noop}, listSendingSubdomains = ${noop}, rollbackEmailRoutingRuleChanges = ${noop};
		export class EmailRoutingRuleCache {}
	`,
} });

async function setup(t) {
	const f = await newDatabase(t, `
		INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_at) VALUES ('admin', 'admin@vlrl.test', 'x', 'Admin', 'admin', 1, 1);
		INSERT INTO users (id, email, password_hash, name, role, created_by_user_id, created_at) VALUES ('racer', 'racer@vlrl.test', 'x', 'Racer', 'user', 'admin', 1);
		INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES ('stranger', 'stranger@other.test', 'x', 'Stranger', 'user', 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('vlrl', 'admin', 'vlrl.test', 'zone', 'active', 1);
		INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('pending', 'admin', 'pending.test', 'zone', 'pending', 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, use_all_domains, created_at) VALUES ('m-racer', 'racer', 'vlrl', 'racer', 0, 1);
		INSERT INTO mailboxes (id, user_id, domain_id, local_part, use_all_domains, created_at) VALUES ('m-stranger', 'stranger', 'vlrl', 'stranger', 0, 1);
		INSERT INTO user_discord_links (user_id, discord_id, created_at) VALUES ('racer', '123456789012345678', 1);
	`);
	globalThis.__mailflareNodeEnv = f.env;
	globalThis.keyOwner = "admin";
	globalThis.routing = [];
	globalThis.failRouting = false;
	t.after(() => { for (const key of ["__mailflareNodeEnv", "keyOwner", "routing", "failRouting"]) delete globalThis[key]; });
	const call = (handler, path, params, method = "GET", body) => handler(
		new Request(`https://mail.vlrl.test${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }),
		{ params: Promise.resolve(params) },
	);
	const aliases = (mailbox = "m-racer") => call(app.listAliases, `/api/v1/mailboxes/${mailbox}/aliases`, { id: mailbox });
	const create = (body, mailbox = "m-racer") => call(app.createAlias, `/api/v1/mailboxes/${mailbox}/aliases`, { id: mailbox }, "POST", body);
	const update = (aliasId, body) => call(app.updateAlias, `/api/v1/mailboxes/m-racer/aliases/${aliasId}`, { id: "m-racer", aliasId }, "PATCH", body);
	const remove = (aliasId) => call(app.deleteAlias, `/api/v1/mailboxes/m-racer/aliases/${aliasId}`, { id: "m-racer", aliasId }, "DELETE");
	return { ...f, call, aliases, create, update, remove };
}

test("an alias is created with its routing rule, listed, relabelled, paused, resumed and deleted", async (t) => {
	const f = await setup(t);
	const created = await f.create({ domainId: "vlrl", localPart: "Stewards", label: "Race Control" });
	assert.equal(created.status, 201);
	const { alias } = await created.json();
	assert.equal(alias.address, "stewards@vlrl.test", "local parts are stored lower-case");
	assert.equal(alias.label, "Race Control");
	assert.equal(alias.enabled, true);
	assert.deepEqual(globalThis.routing, [["ensure", "stewards@vlrl.test"]]);

	const listed = await (await f.aliases()).json();
	assert.deepEqual(listed.aliases.map((row) => row.address), ["stewards@vlrl.test"]);

	const paused = await f.update(alias.id, { enabled: false });
	assert.equal(paused.status, 200);
	assert.equal((await paused.json()).alias.enabled, false);
	const resumed = await f.update(alias.id, { enabled: true, label: null });
	const after = (await resumed.json()).alias;
	assert.equal(after.enabled, true);
	assert.equal(after.label, null);
	assert.deepEqual(globalThis.routing.at(-1), ["ensure", "stewards@vlrl.test"], "resuming restores the routing rule");
	assert.equal((await f.update(alias.id, {})).status, 400, "an empty update is refused");

	const removed = await f.remove(alias.id);
	assert.equal(removed.status, 200);
	assert.deepEqual((await removed.json()).aliases, []);
	assert.deepEqual(globalThis.routing.at(-1), ["delete", "stewards@vlrl.test"]);
	assert.equal((await f.remove(alias.id)).status, 404);
});

test("taken, reserved-looking, inactive-domain and malformed addresses are refused", async (t) => {
	const f = await setup(t);
	const mailboxClash = await f.create({ domainId: "vlrl", localPart: "racer" });
	assert.equal(mailboxClash.status, 409);
	assert.equal((await mailboxClash.json()).code, "address_taken");
	assert.equal((await f.create({ domainId: "vlrl", localPart: "r.a.c.e.r+x" })).status, 409, "dot and plus variants of a mailbox collide");
	assert.equal((await f.create({ domainId: "vlrl", localPart: "media" })).status, 201);
	assert.equal((await f.create({ domainId: "vlrl", localPart: "media" })).status, 409, "an alias collides with an existing alias");
	assert.equal((await f.create({ domainId: "pending", localPart: "media" })).status, 404, "the domain must be active");
	assert.equal((await f.create({ domainId: "vlrl", localPart: "bad address" })).status, 400);
	assert.equal((await f.create({ domainId: "vlrl" })).status, 400, "a local part or generate is required");
});

test("a generated masked alias gets a random address", async (t) => {
	const f = await setup(t);
	const created = await f.create({ domainId: "vlrl", generate: true, label: "Sign-ups" });
	assert.equal(created.status, 201);
	const { alias } = await created.json();
	assert.match(alias.localPart, /^[a-z2-9]{10}$/);
	assert.equal(alias.masked, true);
});

test("a failed Cloudflare routing change leaves no alias behind", async (t) => {
	const f = await setup(t);
	globalThis.failRouting = true;
	const created = await f.create({ domainId: "vlrl", localPart: "protests" });
	assert.equal(created.status, 502);
	assert.equal((await created.json()).code, "routing_failed");
	assert.deepEqual((await (await f.aliases()).json()).aliases, []);
});

test("keys only reach mailboxes of accounts their owner manages, and need a valid key", async (t) => {
	const f = await setup(t);
	assert.equal((await f.aliases("m-stranger")).status, 404);
	assert.equal((await f.create({ domainId: "vlrl", localPart: "sneaky" }, "m-stranger")).status, 404);
	globalThis.keyOwner = null;
	assert.equal((await f.aliases()).status, 401);
});

test("the account list can be filtered by Discord id", async (t) => {
	const f = await setup(t);
	const list = (query) => f.call(app.listAccounts, `/api/v1/accounts${query}`, {}).then((response) => response.json());
	const linked = await list("?discordId=123456789012345678");
	assert.deepEqual(linked.accounts.map((account) => [account.id, account.discordId]), [["racer", "123456789012345678"]]);
	assert.deepEqual((await list("?discordId=999999999999999999")).accounts, []);
	assert.equal((await list("")).accounts.length, 2, "without the filter every managed account is listed");
});
