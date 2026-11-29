import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

// VLRL: the staff directory lists every active address in VLRL Mail and comes first in the composer's suggestions.
const { app, newDatabase } = await loadApp("vlrl-directory", `
	export { loadDirectory, queryDirectory } from "./src/lib/directory/service.ts";
	export { searchDirectory, directoryMatchRank, parseDirectoryLimit } from "./src/lib/directory/directory-utils.ts";
	export { mergeDirectorySuggestions, filterContactSuggestions } from "./src/components/compose/recipient-suggestions-utils.ts";
	export { GET as directoryRoute } from "./src/app/api/directory/route.ts";
`, { mocks: {
	"@/lib/api/auth": "export async function requireSessionUser(){return globalThis.signedIn?{user:{id:'u-john'},error:null}:{user:null,error:Response.json({error:'Unauthorized'},{status:401})}}",
} });

const SEED = `
	INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES
		('u-john', 'jsmith@vlrl.test', 'x', 'John Smith', 'user', 1),
		('u-anna', 'adoe@vlrl.test', 'x', 'adoe', 'user', 1),
		('u-gone', 'gone@vlrl.test', 'x', 'Gone Racer', 'user', 1),
		('u-deleted', 'old@vlrl.test', 'x', 'Old Steward', 'user', 1),
		('u-admin', 'admin@vlrl.test', 'x', 'Admin', 'admin', 1);
	UPDATE users SET disabled = 1 WHERE id = 'u-gone';
	UPDATE users SET deleted_at = 1 WHERE id = 'u-deleted';
	INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES
		('vlrl', 'u-admin', 'vlrl.test', 'manual', 'active', 1),
		('old', 'u-admin', 'old.test', 'manual', 'pending', 1);
	INSERT INTO mailboxes (id, user_id, domain_id, local_part, display_name, type, use_all_domains, created_at) VALUES
		('m-john', 'u-john', 'vlrl', 'jsmith', 'John Smith', 'personal', 0, 1),
		('m-anna', 'u-anna', 'vlrl', 'adoe', NULL, 'personal', 0, 1),
		('m-gone', 'u-gone', 'vlrl', 'gone', 'Gone Racer', 'personal', 0, 1),
		('m-deleted', 'u-deleted', 'vlrl', 'old', 'Old Steward', 'personal', 0, 1),
		('m-off', 'u-admin', 'vlrl', 'paused-box', 'Paused Box', 'personal', 0, 1),
		('m-team', 'u-admin', 'vlrl', 'team', 'League Team', 'shared', 0, 1),
		('m-pending', 'u-admin', 'old', 'legacy', 'Legacy', 'personal', 0, 1);
	UPDATE mailboxes SET disabled = 1 WHERE id = 'm-off';
	INSERT INTO mailbox_aliases (id, mailbox_id, domain_id, local_part, label, enabled, masked, created_at) VALUES
		('a-stewards', 'm-john', 'vlrl', 'stewards', 'Race Control', 1, 0, 1),
		('a-media', 'm-anna', 'vlrl', 'media', NULL, 1, 0, 1),
		('a-paused', 'm-john', 'vlrl', 'protests', 'Protests', 0, 0, 1),
		('a-masked', 'm-john', 'vlrl', 'k7m2p9xq4t', 'Sign-ups', 1, 1, 1),
		('a-gone', 'm-gone', 'vlrl', 'pitwall', 'Pit Wall', 1, 0, 1);
`;

test("the directory lists active people, role aliases and shared mailboxes, and nothing hidden or inactive", async (t) => {
	const f = await newDatabase(t, SEED);
	const entries = await app.loadDirectory(f.db);
	const byEmail = Object.fromEntries(entries.map((entry) => [entry.email, entry]));
	assert.deepEqual(Object.keys(byEmail).sort(), ["adoe@vlrl.test", "jsmith@vlrl.test", "media@vlrl.test", "stewards@vlrl.test", "team@vlrl.test"]);
	assert.deepEqual(byEmail["jsmith@vlrl.test"], { email: "jsmith@vlrl.test", displayName: "John Smith", kind: "person", ownerName: null });
	assert.equal(byEmail["adoe@vlrl.test"].displayName, "adoe", "without a mailbox name the account name is used");
	assert.deepEqual(byEmail["stewards@vlrl.test"], { email: "stewards@vlrl.test", displayName: "Race Control", kind: "role", ownerName: "John Smith" });
	assert.equal(byEmail["media@vlrl.test"].displayName, "media", "an unlabelled alias is named by its address");
	assert.equal(byEmail["team@vlrl.test"].kind, "shared");
});

test("search ranks prefix matches first, then people before roles, and honours the limit", async (t) => {
	const f = await newDatabase(t, SEED);
	const names = async (query, limit = 50) => (await app.queryDirectory(f.db, query, limit)).map((entry) => entry.email);
	assert.deepEqual(await names("smi"), ["jsmith@vlrl.test", "stewards@vlrl.test"], "a word in a name matches; the role John Smith receives follows him");
	assert.deepEqual(await names("ado"), ["adoe@vlrl.test", "media@vlrl.test"], "the address matches too");
	assert.deepEqual(await names("race"), ["stewards@vlrl.test"], "a role is found by its label");
	assert.deepEqual(await names("john"), ["jsmith@vlrl.test", "stewards@vlrl.test"], "a role is found by who receives it, after the person");
	assert.deepEqual(await names("STEW"), ["stewards@vlrl.test"], "search ignores case");
	assert.deepEqual(await names("nobody"), []);
	assert.equal((await names("")).length, 5, "an empty query lists everyone");
	assert.equal((await names("", 2)).length, 2);
	assert.equal(app.parseDirectoryLimit("5000"), 1000);
	assert.equal(app.parseDirectoryLimit("abc"), 1000);
});

test("the route needs a signed-in user and returns the matches", async (t) => {
	const f = await newDatabase(t, SEED);
	globalThis.__mailflareNodeEnv = f.env;
	t.after(() => { delete globalThis.__mailflareNodeEnv; delete globalThis.signedIn; });
	globalThis.signedIn = false;
	assert.equal((await app.directoryRoute(new Request("https://mail.vlrl.test/api/directory?q=smith"))).status, 401);
	globalThis.signedIn = true;
	const response = await app.directoryRoute(new Request("https://mail.vlrl.test/api/directory?q=smith"));
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("cache-control"), "private, no-store");
	assert.deepEqual((await response.json()).entries.map((entry) => entry.email), ["jsmith@vlrl.test", "stewards@vlrl.test"]);
});

test("composer suggestions put the directory first, then contacts, one per address, and keep blocks", () => {
	const directory = [
		{ email: "jsmith@vlrl.test", displayName: "John Smith", kind: "person", ownerName: null },
		{ email: "stewards@vlrl.test", displayName: "Race Control", kind: "role", ownerName: "John Smith" },
		{ email: "blocked@vlrl.test", displayName: "Blocked Staffer", kind: "person", ownerName: null },
	];
	const contacts = [
		{ email: "Alice@example.com", displayName: "Alice", hasAvatar: false, blocked: false },
		{ email: "JSmith@vlrl.test", displayName: "Johnny (old contact name)", hasAvatar: true, blocked: false },
		{ email: "blocked@vlrl.test", displayName: null, hasAvatar: false, blocked: true },
	];
	const merged = app.mergeDirectorySuggestions(directory, contacts);
	assert.deepEqual(merged.map((item) => item.email), ["jsmith@vlrl.test", "stewards@vlrl.test", "blocked@vlrl.test", "Alice@example.com"]);
	assert.equal(merged[0].displayName, "John Smith", "the directory entry wins over a contact for the same address");
	assert.deepEqual(merged[1].directory, { kind: "role", ownerName: "John Smith" });
	assert.equal(merged[3].directory, undefined);
	const visible = app.filterContactSuggestions(merged, ["\"John Smith\" <jsmith@vlrl.test>"]);
	assert.deepEqual(visible.map((item) => item.email), ["stewards@vlrl.test", "Alice@example.com"], "a blocked address and one already in the chips are hidden");
	const many = Array.from({ length: 12 }, (_, index) => ({ email: `p${index}@vlrl.test`, displayName: `P${index}`, kind: "person", ownerName: null }));
	assert.equal(app.mergeDirectorySuggestions(many, contacts).length, 8, "the dropdown stays at eight entries");
});
