import { DISCORD_TOKEN_URL, DISCORD_USER_URL, isDiscordUserId, type DiscordConfig } from "./discord-utils";

const DISCORD_TIMEOUT_MS = 10_000;

/** Discord's error body, trimmed for logs. Error responses carry no token or secret. */
async function describeFailure(response: Response): Promise<string> {
	const body = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
	return `HTTP ${response.status}${body ? ` ${body}` : ""}`;
}

/**
 * Trades the authorization code for a token and returns the Discord user id it belongs to, or null.
 * Each failure is logged (status and Discord's error text only) so a refused sign-in can be diagnosed.
 */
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
	if (!tokenResponse.ok) {
		console.warn(`Discord sign-in: code exchange refused (${await describeFailure(tokenResponse)}); redirect_uri=${redirectUri}`);
		return null;
	}
	const token = (await tokenResponse.json().catch(() => null)) as { access_token?: unknown } | null;
	if (typeof token?.access_token !== "string") {
		console.warn("Discord sign-in: code exchange answered without an access token");
		return null;
	}

	const userResponse = await fetch(DISCORD_USER_URL, {
		headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" },
		signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
	});
	if (!userResponse.ok) {
		console.warn(`Discord sign-in: user lookup refused (${await describeFailure(userResponse)})`);
		return null;
	}
	const user = (await userResponse.json().catch(() => null)) as { id?: unknown } | null;
	if (!isDiscordUserId(user?.id)) {
		console.warn("Discord sign-in: user lookup answered without a valid id");
		return null;
	}
	return user.id;
}
