import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getEnv } from "@/lib/cloudflare";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { completeLogin } from "@/lib/auth/login-response";
import { allowLoginAttempt } from "@/lib/auth/rate-limit";
import { trustedResetOrigin } from "@/lib/auth/password-reset-utils";
import { fetchDiscordUserId } from "@/lib/auth/discord";
import { findUserIdByDiscordId } from "@/lib/auth/discord-links";
import {
	DISCORD_CALLBACK_PATH,
	DISCORD_COMPLETE_PATH,
	DISCORD_DONE_COOKIE,
	DISCORD_DONE_MAX_AGE_SECONDS,
	DISCORD_SESSION_PATH,
	DISCORD_STATE_COOKIE,
	discordRedirectUri,
	getDiscordConfig,
	readDiscordState,
	statesMatch,
	type DiscordLoginErrorCode,
} from "@/lib/auth/discord-utils";

export const dynamic = "force-dynamic";

/**
 * VLRL: Discord returns here. The core system has already decided who may have an account and
 * linked it to a Discord id, so the only check is that the id belongs to an enabled account.
 */
export async function GET(request: Request) {
	const env = getEnv();
	const origin = trustedResetOrigin(env, request.url);
	const config = getDiscordConfig(env);
	if (!config || !origin) return fail(origin ?? new URL(request.url).origin, "not_configured");

	const url = new URL(request.url);
	const saved = readDiscordState((await cookies()).get(DISCORD_STATE_COOKIE)?.value);
	if (url.searchParams.get("error")) return fail(origin, "cancelled");
	const code = url.searchParams.get("code");
	if (!saved || !code || !statesMatch(saved, url.searchParams.get("state"))) {
		console.warn(`Discord sign-in: ${!saved ? "state cookie missing or malformed" : !code ? "no code in the callback" : "state does not match the cookie"}`);
		return fail(origin, "failed");
	}
	if (!(await allowLoginAttempt(env, request))) return fail(origin, "rate_limited");

	let discordId: string | null;
	try {
		discordId = await fetchDiscordUserId(config, code, discordRedirectUri(origin));
	} catch (error) {
		console.warn("Discord sign-in failed", error);
		discordId = null;
	}
	if (!discordId) return fail(origin, "failed");

	// Read the primary, like session checks: a link or disable another admin just wrote must count.
	const db = getDb({ DB: env.DB_PRIMARY ?? env.DB });
	const userId = await findUserIdByDiscordId(db, discordId);
	const [user] = userId
		? await db.select({ id: users.id, disabled: users.disabled, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId)).limit(1)
		: [];
	if (!user) return fail(origin, "not_linked");
	if (user.disabled || user.deletedAt) return fail(origin, "account_disabled");

	// completeLogin answers JSON for the password form; keep its cookies and redirect the browser instead.
	const login = await completeLogin(env, request, user.id);
	// The finishing page syncs the web client's stored token to this session before opening the inbox.
	const response = NextResponse.redirect(new URL(DISCORD_COMPLETE_PATH, origin), 303);
	for (const cookie of login.cookies.getAll()) response.cookies.set(cookie);
	response.cookies.set(DISCORD_DONE_COOKIE, "1", {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "strict",
		path: DISCORD_SESSION_PATH,
		maxAge: DISCORD_DONE_MAX_AGE_SECONDS,
	});
	clearState(response);
	response.headers.set("Cache-Control", "no-store");
	return response;
}

function fail(origin: string, code: DiscordLoginErrorCode) {
	const response = NextResponse.redirect(new URL(`/login?discord=${code}`, origin), 303);
	clearState(response);
	response.headers.set("Cache-Control", "no-store");
	return response;
}

function clearState(response: NextResponse) {
	response.cookies.set(DISCORD_STATE_COOKIE, "", { httpOnly: true, path: DISCORD_CALLBACK_PATH, maxAge: 0 });
}
