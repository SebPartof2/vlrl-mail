import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { parseDirectoryLimit } from "@/lib/directory/directory-utils";
import { queryDirectory } from "@/lib/directory/service";

export const dynamic = "force-dynamic";

/** VLRL: the staff directory for any signed-in account. `?q=` searches; `?limit=` caps the result. */
export async function GET(request: Request) {
	const env = getEnv();
	const session = await requireSessionUser(env, request);
	if (session.error) return session.error;
	const url = new URL(request.url);
	const entries = await queryDirectory(getDb(env), url.searchParams.get("q") ?? "", parseDirectoryLimit(url.searchParams.get("limit")));
	const response = NextResponse.json({ entries });
	response.headers.set("Cache-Control", "private, no-store");
	return response;
}
