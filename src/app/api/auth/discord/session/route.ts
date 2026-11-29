import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getEnv } from "@/lib/cloudflare";
import { isSameOriginRequest } from "@/lib/auth/origin";
import { getUserFromSession, SESSION_COOKIE } from "@/lib/auth/session";
import { DISCORD_DONE_COOKIE, DISCORD_SESSION_PATH } from "@/lib/auth/discord-utils";

export const dynamic = "force-dynamic";

/**
 * VLRL: hands the page the token of the session a Discord sign-in just created, as the password and passkey
 * sign-ins do in their JSON response. The web client sends its stored token as a bearer header ahead of the
 * cookie, so without this it would keep acting as the previously signed-in account. Answers only a same-origin
 * POST carrying the one-time marker the callback set, and only for a live, enabled session.
 */
export async function POST(request: Request) {
	if (!isSameOriginRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	const jar = await cookies();
	const token = jar.get(SESSION_COOKIE)?.value;
	const marked = jar.get(DISCORD_DONE_COOKIE)?.value === "1";
	const user = marked && token ? await getUserFromSession(getEnv(), token) : null;
	const response = user && !user.disabled && !user.deletedAt
		? NextResponse.json({ ok: true, token, redirect: "/inbox" })
		: NextResponse.json({ error: "Sign in again" }, { status: 401 });
	response.headers.set("Cache-Control", "no-store");
	response.cookies.set(DISCORD_DONE_COOKIE, "", { httpOnly: true, path: DISCORD_SESSION_PATH, maxAge: 0 });
	return response;
}
