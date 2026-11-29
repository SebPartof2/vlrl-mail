import { DISCORD_TOKEN_URL, DISCORD_USER_URL, isDiscordUserId, type DiscordConfig } from "./discord-utils";

const DISCORD_TIMEOUT_MS = 10_000;

/** Trades the authorization code for a token and returns the Discord user id it belongs to, or null. */
export async function fetchDiscordUserId(config: DiscordConfig, code: string, redirectUri: string): Promise<string | null> {
	const tokenResponse = await fetch(DISCORD_TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: new URLSearchParams({
			client_id: config.clientId,
			client_secret: config.clientSecret,
			grant_type: "authorization_code",
			code,
			redirect_uri: redirectUri,
		}),
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
	});
	if (!tokenResponse.ok) return null;
	const token = (await tokenResponse.json().catch(() => null)) as { access_token?: unknown; token_type?: unknown } | null;
	if (typeof token?.access_token !== "string") return null;

	const userResponse = await fetch(DISCORD_USER_URL, {
		headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" },
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
	});
	if (!userResponse.ok) return null;
	const user = (await userResponse.json().catch(() => null)) as { id?: unknown } | null;
	return isDiscordUserId(user?.id) ? user.id : null;
}
