import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { trustedResetOrigin } from "@/lib/auth/password-reset-utils";
import {
	buildDiscordAuthorizeUrl,
	DISCORD_CALLBACK_PATH,
	DISCORD_STATE_COOKIE,
	DISCORD_STATE_MAX_AGE_SECONDS,
	discordRedirectUri,
	getDiscordConfig,
	randomDiscordState,
} from "@/lib/auth/discord-utils";

export const dynamic = "force-dynamic";

/** VLRL: starts "Sign in with Discord". The callback adds the account to the switcher like a password login. */
export async function GET(request: Request) {
	const env = getEnv();
	const config = getDiscordConfig(env);
	const origin = trustedResetOrigin(env, request.url);
	if (!config || !origin) {
		return NextResponse.redirect(new URL("/login?discord=not_configured", origin ?? request.url), 303);
	}
	const state = randomDiscordState();
	const response = NextResponse.redirect(buildDiscordAuthorizeUrl(config, discordRedirectUri(origin), state), 303);
	response.headers.set("Cache-Control", "no-store");
	response.cookies.set(DISCORD_STATE_COOKIE, state, {
		httpOnly: true,
		secure: process.env.NODE_ENV === "production",
		sameSite: "lax",
		path: DISCORD_CALLBACK_PATH,
		maxAge: DISCORD_STATE_MAX_AGE_SECONDS,
	});
	return response;
}
