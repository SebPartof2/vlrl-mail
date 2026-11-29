/**
 * VLRL: "Sign in with Discord". The core system links each account to a Discord user id
 * (`user_discord_links`); Discord only proves which user is signing in. Pure helpers, no I/O.
 */

export const DISCORD_STATE_COOKIE = "vlrl_discord_state";
export const DISCORD_STATE_MAX_AGE_SECONDS = 600;
export const DISCORD_CALLBACK_PATH = "/api/auth/discord/callback";
export const DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
export const DISCORD_TOKEN_URL = "https://discord.com/api/oauth2/token";
export const DISCORD_USER_URL = "https://discord.com/api/users/@me";

/**
 * After a Discord sign-in the browser lands on DISCORD_COMPLETE_PATH, which fetches the new session's token
 * from DISCORD_SESSION_PATH so the web client's stored bearer token (sent before the cookie) matches the
 * account that just signed in. The marker cookie limits that endpoint to the moments right after a callback.
 */
export const DISCORD_COMPLETE_PATH = "/discord-complete";
export const DISCORD_SESSION_PATH = "/api/auth/discord/session";
export const DISCORD_DONE_COOKIE = "vlrl_discord_done";
export const DISCORD_DONE_MAX_AGE_SECONDS = 120;

/** Codes the callback hands back to /login?discord=<code>; the page maps each to a message. */
export type DiscordLoginErrorCode = "not_configured" | "cancelled" | "failed" | "not_linked" | "account_disabled" | "rate_limited";

export type DiscordConfig = { clientId: string; clientSecret: string };

export function getDiscordConfig(env: { DISCORD_CLIENT_ID?: string; DISCORD_CLIENT_SECRET?: string }): DiscordConfig | null {
	const clientId = env.DISCORD_CLIENT_ID?.trim();
	const clientSecret = env.DISCORD_CLIENT_SECRET?.trim();
	return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function discordRedirectUri(origin: string): string {
	return `${origin}${DISCORD_CALLBACK_PATH}`;
}

/** Only the `identify` scope: the id is all the mail app needs, the core system did the rest. */
export function buildDiscordAuthorizeUrl(config: DiscordConfig, redirectUri: string, state: string): string {
	const url = new URL(DISCORD_AUTHORIZE_URL);
	url.searchParams.set("client_id", config.clientId);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("redirect_uri", redirectUri);
	url.searchParams.set("scope", "identify");
	url.searchParams.set("state", state);
	url.searchParams.set("prompt", "none");
	return url.toString();
}

/** The state cookie as set by the start route, or null when it is missing or malformed. */
export function readDiscordState(cookie: string | undefined): string | null {
	return cookie && /^[A-Za-z0-9_-]{32,128}$/.test(cookie) ? cookie : null;
}

/** Compares without an early exit, so the time taken does not reveal how much of the state matched. */
export function statesMatch(expected: string, received: string | null): boolean {
	if (!received || received.length !== expected.length) return false;
	let difference = 0;
	for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ received.charCodeAt(index);
	return difference === 0;
}

export function isDiscordUserId(value: unknown): value is string {
	return typeof value === "string" && /^\d{17,20}$/.test(value);
}

export function randomDiscordState(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
