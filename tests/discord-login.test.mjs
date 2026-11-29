import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// VLRL: "Sign in with Discord" helpers. The routes only add I/O around these.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "vlrl-discord-login-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

await build({
	entryPoints: [join(root, "src/lib/auth/discord-utils.ts")],
	outfile: join(outDir, "discord-utils.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	logLevel: "silent",
	alias: { "@": join(root, "src") },
});
const discord = await import(pathToFileURL(join(outDir, "discord-utils.mjs")).href);

test("the button is offered only when both the client id and secret are set", () => {
	assert.equal(discord.getDiscordConfig({}), null);
	assert.equal(discord.getDiscordConfig({ DISCORD_CLIENT_ID: "123" }), null);
	assert.equal(discord.getDiscordConfig({ DISCORD_CLIENT_ID: " 123 ", DISCORD_CLIENT_SECRET: "  " }), null);
	assert.deepEqual(discord.getDiscordConfig({ DISCORD_CLIENT_ID: " 123 ", DISCORD_CLIENT_SECRET: " s " }), { clientId: "123", clientSecret: "s" });
});

test("the authorize URL asks only for the identify scope and carries the state and exact redirect URI", () => {
	const url = new URL(discord.buildDiscordAuthorizeUrl({ clientId: "123", clientSecret: "s" }, discord.discordRedirectUri("https://mail.example.com"), "state-value"));
	assert.equal(url.origin + url.pathname, "https://discord.com/oauth2/authorize");
	assert.equal(url.searchParams.get("client_id"), "123");
	assert.equal(url.searchParams.get("scope"), "identify");
	assert.equal(url.searchParams.get("response_type"), "code");
	assert.equal(url.searchParams.get("state"), "state-value");
	assert.equal(url.searchParams.get("redirect_uri"), "https://mail.example.com/api/auth/discord/callback");
	assert.equal(url.searchParams.has("client_secret"), false, "the secret never leaves the server");
});

test("states are random, URL-safe and checked exactly", () => {
	const a = discord.randomDiscordState();
	const b = discord.randomDiscordState();
	assert.notEqual(a, b);
	assert.match(a, /^[A-Za-z0-9_-]{43}$/);
	assert.equal(discord.readDiscordState(a), a);
	assert.equal(discord.readDiscordState(undefined), null);
	assert.equal(discord.readDiscordState("short"), null);
	assert.equal(discord.readDiscordState(`${a}"; injected`), null);
	assert.equal(discord.statesMatch(a, a), true);
	assert.equal(discord.statesMatch(a, b), false);
	assert.equal(discord.statesMatch(a, a.slice(0, -1)), false);
	assert.equal(discord.statesMatch(a, null), false);
});

test("only a Discord snowflake is accepted as a user id", () => {
	assert.equal(discord.isDiscordUserId("123456789012345678"), true);
	assert.equal(discord.isDiscordUserId("12345678901234567890"), true);
	assert.equal(discord.isDiscordUserId("1234"), false);
	assert.equal(discord.isDiscordUserId("12345678901234567a"), false);
	assert.equal(discord.isDiscordUserId(123456789012345678), false);
	assert.equal(discord.isDiscordUserId(undefined), false);
});
