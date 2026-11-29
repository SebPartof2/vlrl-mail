import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

// VLRL: the core system links accounts to Discord ids over the admin API; "Sign in with Discord"
// signs in whichever enabled account carries the id Discord vouches for.
const { app, newDatabase } = await loadApp("discord-account-link", `
	export { PATCH as patchV1Account, GET as getV1Account } from "./src/app/api/v1/accounts/[id]/route.ts";
	export { GET as discordStart } from "./src/app/api/auth/discord/route.ts";
	export { GET as discordCallback } from "./src/app/api/auth/discord/callback/route.ts";
	export { POST as discordSession } from "./src/app/api/auth/discord/session/route.ts";
	export { createSession } from "./src/lib/auth/session.ts";
	export { hashPassword } from "./src/lib/auth/password.ts";
`, { mocks: {
	"@/lib/api/admin-auth": "export async function authenticateAdminApiKey(){return {userId:'admin',user:{id:'admin',role:'admin',isPrimaryAdmin:true}}} export async function canManageAdminAccounts(){return true}",
	// Stands in for Discord: the code exchange answers with globalThis.discordUserId.
	"@/lib/auth/discord": "export async function fetchDiscordUserId(config, code, redirectUri){globalThis.discordCalls.push({config, code, redirectUri}); return globalThis.discordUserId ?? null}",
	"next/headers": "export async function cookies(){return {get:(name)=>name in globalThis.cookieJar?{name,value:globalThis.cookieJar[name]}:undefined}}",
} });

const DISCORD_ID = "123456789012345678";

async function setup(t, { configured = true } = {}) {
	const fixture = await newDatabase(t, "");
	const hash = app.hashPassword("correct horse");
	const insert = fixture.sqlite.prepare("INSERT INTO users (id, email, password_hash, name, role, is_primary_admin, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1)");
	insert.run("admin", "admin@example.com", hash, "Admin", "admin", 1, null);
	insert.run("member", "member@example.com", hash, "Member", "user", 0, "admin");
	insert.run("other", "other@example.com", hash, "Other", "user", 0, "admin");
	Object.assign(fixture.env, { APP_URL: "https://mail.example.com" }, configured ? { DISCORD_CLIENT_ID: "client", DISCORD_CLIENT_SECRET: "secret" } : {});
	globalThis.__mailflareNodeEnv = fixture.env;
	globalThis.cookieJar = {};
	globalThis.discordCalls = [];
	globalThis.discordUserId = null;
	t.after(() => {
		delete globalThis.__mailflareNodeEnv;
		delete globalThis.cookieJar;
		delete globalThis.discordCalls;
		delete globalThis.discordUserId;
	});
	const patch = (id, extra) => app.patchV1Account(new Request(`http://localhost/api/v1/accounts/${id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: id, role: "user", disabled: false, canManageMailboxes: false, ...extra }),
	}), { params: Promise.resolve({ id }) });
	const linked = (id) => fixture.sqlite.prepare("SELECT discord_id FROM user_discord_links WHERE user_id = ?").get(id)?.discord_id ?? null;
	const link = (id, discordId) => fixture.sqlite.prepare("INSERT INTO user_discord_links (user_id, discord_id, created_at) VALUES (?, ?, 1)").run(id, discordId);
	const sessions = (id) => fixture.sqlite.prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?").get(id).n;
	return { ...fixture, patch, linked, link, sessions };
}

/** Runs the start route, then returns to the callback the way Discord would. */
async function signIn({ state, code = "the-code", error } = {}) {
	const start = await app.discordStart(new Request("https://mail.example.com/api/auth/discord"));
	const saved = start.cookies.get("vlrl_discord_state")?.value;
	if (saved) globalThis.cookieJar.vlrl_discord_state = saved;
	const url = new URL("https://mail.example.com/api/auth/discord/callback");
	if (error) {
		url.searchParams.set("error", error);
	} else {
		url.searchParams.set("code", code);
		url.searchParams.set("state", state ?? saved);
	}
	return { start, callback: await app.discordCallback(new Request(url)) };
}

const discordResult = (response) => new URL(response.headers.get("location")).searchParams.get("discord");

test("the admin API links, reads, refuses a duplicate and unlinks a Discord id; a change signs the account out", async (t) => {
	const f = await setup(t);
	await app.createSession(f.env, "member");
	assert.equal((await f.patch("member", { discordId: DISCORD_ID })).status, 200);
	assert.equal(f.linked("member"), DISCORD_ID);
	assert.equal(f.sessions("member"), 0, "linking a new identity revokes existing sessions");
	const read = await app.getV1Account(new Request("http://localhost/api/v1/accounts/member"), { params: Promise.resolve({ id: "member" }) });
	assert.equal((await read.json()).account.discordId, DISCORD_ID);

	const taken = await f.patch("other", { discordId: DISCORD_ID });
	assert.equal(taken.status, 409);
	assert.equal((await taken.json()).code, "discord_id_taken");
	assert.equal(f.linked("other"), null);

	await app.createSession(f.env, "member");
	assert.equal((await f.patch("member", {})).status, 200, "omitting discordId leaves the link alone");
	assert.equal(f.linked("member"), DISCORD_ID);
	assert.equal(f.sessions("member"), 1, "an unrelated save keeps sessions");

	assert.equal((await f.patch("member", { discordId: null })).status, 200);
	assert.equal(f.linked("member"), null);
	assert.equal(f.sessions("member"), 0);
	assert.equal((await f.patch("member", { discordId: "12" })).status, 400);
});

test("a linked Discord id signs in to its account and lands on the inbox", async (t) => {
	const f = await setup(t);
	f.link("member", DISCORD_ID);
	globalThis.discordUserId = DISCORD_ID;
	const { start, callback } = await signIn();
	assert.equal(new URL(start.headers.get("location")).origin, "https://discord.com");
	assert.equal(callback.status, 303);
	assert.equal(callback.headers.get("location"), "https://mail.example.com/discord-complete", "the finishing page syncs the client token first");
	assert.ok(callback.cookies.get("ep_session")?.value, "a session cookie is set");
	assert.equal(callback.cookies.get("vlrl_discord_done")?.value, "1", "the one-time marker for the session endpoint is set");
	assert.equal(f.sessions("member"), 1);
	assert.equal(globalThis.discordCalls[0].redirectUri, "https://mail.example.com/api/auth/discord/callback");
	assert.equal(callback.cookies.get("vlrl_discord_state")?.value, "", "the one-time state is cleared");
});

test("an unlinked, disabled or deleted account, a bad state or a cancelled prompt never signs in", async (t) => {
	const f = await setup(t);
	globalThis.discordUserId = DISCORD_ID;
	assert.equal(discordResult((await signIn()).callback), "not_linked");

	f.link("member", DISCORD_ID);
	f.sqlite.prepare("UPDATE users SET disabled = 1 WHERE id = 'member'").run();
	assert.equal(discordResult((await signIn()).callback), "account_disabled");
	f.sqlite.prepare("UPDATE users SET disabled = 0, deleted_at = 1 WHERE id = 'member'").run();
	assert.equal(discordResult((await signIn()).callback), "account_disabled");
	f.sqlite.prepare("UPDATE users SET deleted_at = NULL WHERE id = 'member'").run();

	const calls = globalThis.discordCalls.length;
	assert.equal(discordResult((await signIn({ state: "x".repeat(43) })).callback), "failed", "a forged state is refused");
	assert.equal(globalThis.discordCalls.length, calls, "Discord is not asked when the state is wrong");
	assert.equal(discordResult((await signIn({ error: "access_denied" })).callback), "cancelled");

	globalThis.discordUserId = null;
	assert.equal(discordResult((await signIn()).callback), "failed", "Discord refusing the code fails closed");
	assert.equal(f.sessions("member"), 0);
});

test("deleting an account removes its link, so the Discord id can be linked again", async (t) => {
	const f = await setup(t);
	f.link("member", DISCORD_ID);
	f.sqlite.exec("PRAGMA foreign_keys = ON; DELETE FROM users WHERE id = 'member'");
	assert.equal(f.linked("member"), null);
	assert.equal((await f.patch("other", { discordId: DISCORD_ID })).status, 200);
});

test("before the Discord migration, sessions and account reads still work and Discord answers safely", async (t) => {
	const f = await setup(t);
	f.sqlite.exec("DROP TABLE user_discord_links");
	await app.createSession(f.env, "member");
	assert.equal(f.sessions("member"), 1, "creating a session does not touch the new table");
	const read = await app.getV1Account(new Request("http://localhost/api/v1/accounts/member"), { params: Promise.resolve({ id: "member" }) });
	assert.equal(read.status, 200);
	assert.equal((await read.json()).account.discordId, null);
	assert.equal((await f.patch("member", {})).status, 200, "an unrelated update still works");
	const linking = await f.patch("member", { discordId: DISCORD_ID });
	assert.equal(linking.status, 503);
	assert.equal((await linking.json()).code, "migration_required");
	globalThis.discordUserId = DISCORD_ID;
	assert.equal(discordResult((await signIn()).callback), "not_linked");
});

// VLRL: the web client sends its stored token ahead of the cookie, so after a Discord redirect the finishing page
// must fetch the new session's token, or it keeps acting as the previously signed-in account.
test("right after a Discord sign-in the page can fetch the new session token, once and same-origin only", async (t) => {
	const f = await setup(t);
	f.link("member", DISCORD_ID);
	globalThis.discordUserId = DISCORD_ID;
	const { callback } = await signIn();
	const token = callback.cookies.get("ep_session").value;
	const session = (headers = { "Sec-Fetch-Site": "same-origin" }) => app.discordSession(new Request("https://mail.example.com/api/auth/discord/session", { method: "POST", headers }));

	globalThis.cookieJar = { ep_session: token, vlrl_discord_done: "1" };
	assert.equal((await session({ "Sec-Fetch-Site": "cross-site" })).status, 403, "another site cannot read it");
	const ok = await session();
	assert.equal(ok.status, 200);
	assert.deepEqual(await ok.json(), { ok: true, token, redirect: "/inbox" });
	assert.equal(ok.cookies.get("vlrl_discord_done")?.value, "", "the marker is cleared after use");

	globalThis.cookieJar = { ep_session: token };
	assert.equal((await session()).status, 401, "without the marker the endpoint does not hand out tokens");
	globalThis.cookieJar = { ep_session: "sess_not_a_live_session", vlrl_discord_done: "1" };
	assert.equal((await session()).status, 401, "only a live session is returned");
	f.sqlite.prepare("UPDATE users SET disabled = 1 WHERE id = 'member'").run();
	globalThis.cookieJar = { ep_session: token, vlrl_discord_done: "1" };
	assert.equal((await session()).status, 401, "a disabled account gets nothing");
});

test("without a Discord client id and secret the flow reports it is not configured", async (t) => {
	await setup(t, { configured: false });
	const start = await app.discordStart(new Request("https://mail.example.com/api/auth/discord"));
	assert.equal(start.headers.get("location"), "https://mail.example.com/login?discord=not_configured");
});
