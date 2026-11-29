import assert from "node:assert/strict";
import test from "node:test";
import { loadApp } from "./helpers/real-db.mjs";

// VLRL: staff profile pictures are shared with every signed-in staff member; a saved contact photo still wins.
const { app, newDatabase } = await loadApp("vlrl-staff-avatars", `
	export { GET as contactAvatar } from "./src/app/api/contacts/avatar/route.ts";
	export { getStaffAvatarKeys, loadDirectory } from "./src/lib/directory/service.ts";
`, { mocks: {
	"@/lib/auth/cookies": "export async function requireUser(){return globalThis.currentUser} export async function getCurrentUser(){return globalThis.currentUser}",
} });

const SEED = `
	INSERT INTO users (id, email, password_hash, name, role, avatar_key, created_at) VALUES
		('u-view', 'viewer@vlrl.test', 'x', 'Viewer', 'user', NULL, 1),
		('u-john', 'jsmith@vlrl.test', 'x', 'John Smith', 'user', 'avatars/john', 1),
		('u-anna', 'adoe@vlrl.test', 'x', 'Anna Doe', 'user', NULL, 1),
		('u-gone', 'gone@vlrl.test', 'x', 'Gone Racer', 'user', 'avatars/gone', 1),
		('u-del', 'delegate@vlrl.test', 'x', 'Delegate', 'user', NULL, 1),
		('u-admin', 'admin@vlrl.test', 'x', 'Admin', 'admin', 'avatars/admin', 1);
	UPDATE users SET disabled = 1 WHERE id = 'u-gone';
	INSERT INTO domains (id, user_id, hostname, zone_id, status, created_at) VALUES ('vlrl', 'u-admin', 'vlrl.test', 'manual', 'active', 1);
	INSERT INTO mailboxes (id, user_id, domain_id, local_part, display_name, type, use_all_domains, created_at) VALUES
		('m-view', 'u-view', 'vlrl', 'viewer', 'Viewer', 'personal', 0, 1),
		('m-john', 'u-john', 'vlrl', 'jsmith', 'John Smith', 'personal', 0, 1),
		('m-anna', 'u-anna', 'vlrl', 'adoe', 'Anna Doe', 'personal', 0, 1),
		('m-gone', 'u-gone', 'vlrl', 'gone', 'Gone Racer', 'personal', 0, 1),
		('m-team', 'u-admin', 'vlrl', 'team', 'League Team', 'shared', 0, 1);
	INSERT INTO mailbox_aliases (id, mailbox_id, domain_id, local_part, label, enabled, masked, created_at) VALUES
		('a-stewards', 'm-john', 'vlrl', 'stewards', 'Race Control', 1, 0, 1),
		('a-masked', 'm-john', 'vlrl', 'k7m2p9xq4t', NULL, 1, 1, 1),
		('a-team', 'm-team', 'vlrl', 'media', 'Media', 1, 0, 1);
	INSERT INTO mailbox_access (id, mailbox_id, user_id, permission, created_at) VALUES ('acc', 'm-team', 'u-del', 'read_only', 1);
`;

async function setup(t) {
	const f = await newDatabase(t, SEED);
	const objects = new Set(["avatars/john", "avatars/gone", "avatars/admin", "contact-avatars/anna"]);
	f.env.BUCKET = { get: async (key) => (objects.has(key) ? { body: key, httpMetadata: { contentType: "image/webp" }, httpEtag: `"${key}"` } : null) };
	globalThis.__mailflareNodeEnv = f.env;
	globalThis.currentUser = { id: "u-view", role: "user", email: "viewer@vlrl.test" };
	t.after(() => { delete globalThis.__mailflareNodeEnv; delete globalThis.currentUser; });
	const avatar = async (address, mailboxId = "m-view") => {
		const response = await app.contactAvatar(new Request(`https://mail.vlrl.test/api/contacts/avatar?mailboxId=${mailboxId}&address=${encodeURIComponent(address)}`));
		return response.status === 200 ? await response.text() : response.status;
	};
	return { ...f, avatar };
}

test("a staff member's own picture is shown to other staff, for their address and their role aliases", async (t) => {
	const f = await setup(t);
	assert.equal(await f.avatar("jsmith@vlrl.test"), "avatars/john");
	assert.equal(await f.avatar("JSmith@vlrl.test"), "avatars/john", "addresses are compared case-insensitively");
	assert.equal(await f.avatar("stewards@vlrl.test"), "avatars/john", "a role alias shows its owner's picture");
});

test("suspended accounts, masked aliases, shared mailboxes, people without a picture and outsiders show none", async (t) => {
	const f = await setup(t);
	assert.equal(await f.avatar("gone@vlrl.test"), 404);
	assert.equal(await f.avatar("k7m2p9xq4t@vlrl.test"), 404, "a masked alias never reveals who is behind it");
	assert.equal(await f.avatar("team@vlrl.test"), 404);
	assert.equal(await f.avatar("media@vlrl.test"), 404, "an alias of a shared mailbox is not one person");
	assert.equal(await f.avatar("adoe@vlrl.test"), 404);
	assert.equal(await f.avatar("stranger@example.com"), 404);
});

test("a photo the viewer saved on a contact still wins over the staff picture", async (t) => {
	const f = await setup(t);
	f.sqlite.exec("INSERT INTO contacts (id, user_id, email, avatar_key, source, created_at) VALUES ('c1', 'u-view', 'adoe@vlrl.test', 'contact-avatars/anna', 'manual', 1), ('c2', 'u-view', 'jsmith@vlrl.test', 'contact-avatars/anna', 'manual', 1)");
	assert.equal(await f.avatar("adoe@vlrl.test"), "contact-avatars/anna");
	assert.equal(await f.avatar("jsmith@vlrl.test"), "contact-avatars/anna");
});

test("a delegate sees staff pictures, but not the mailbox's contact photos for addresses they have not seen", async (t) => {
	const f = await setup(t);
	// The shared mailbox belongs to the admin; the delegate reads it with read_only access.
	f.sqlite.exec("INSERT INTO contacts (id, user_id, email, avatar_key, source, created_at) VALUES ('c1', 'u-admin', 'friend@example.com', 'contact-avatars/anna', 'manual', 1)");
	globalThis.currentUser = { id: "u-del", role: "user", email: "delegate@vlrl.test" };
	assert.equal(await f.avatar("jsmith@vlrl.test", "m-team"), "avatars/john");
	assert.equal(await f.avatar("friend@example.com", "m-team"), 404);
	assert.equal(await f.avatar("jsmith@vlrl.test", "m-john"), 404, "a mailbox the viewer cannot read serves nothing");
});

test("directory entries say whether a picture exists", async (t) => {
	const f = await setup(t);
	const byEmail = Object.fromEntries((await app.loadDirectory(f.db)).map((entry) => [entry.email, entry.hasAvatar]));
	assert.deepEqual(byEmail, { "viewer@vlrl.test": false, "jsmith@vlrl.test": true, "adoe@vlrl.test": false, "team@vlrl.test": false, "stewards@vlrl.test": true, "media@vlrl.test": false });
	assert.deepEqual([...(await app.getStaffAvatarKeys(f.db)).keys()].sort(), ["jsmith@vlrl.test", "stewards@vlrl.test"]);
});
