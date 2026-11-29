import { NextResponse } from "next/server";
import { and, eq, or } from "drizzle-orm";
import { getEnv } from "@/lib/cloudflare";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { authenticateAdminApiKey, canManageAdminAccounts } from "@/lib/api/admin-auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { createUserAccountSchema } from "@/lib/validators";
import { accountListItemFromUser } from "@/app/api/accounts/utils";
import { createAccountResponse } from "@/app/api/accounts/create";
import { findUserIdByDiscordId, getDiscordIds } from "@/lib/auth/discord-links";

export async function GET(request: Request) {
	const env = getEnv();
	const auth = await authenticateAdminApiKey(env, request, "accounts");
	if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	if (!(await canManageAdminAccounts(env))) return NextResponse.json({ error: "A Pro or Team license is required to manage accounts" }, { status: 403 });
	const db = getDb(env);
	// VLRL: `?discordId=` narrows the list to the account linked to that Discord user.
	const discordId = new URL(request.url).searchParams.get("discordId");
	const linkedUserId = discordId ? await findUserIdByDiscordId(db, discordId) : null;
	if (discordId && !linkedUserId) return NextResponse.json({ accounts: [] });
	const managed = or(eq(users.id, auth.userId), eq(users.createdByUserId, auth.userId));
	const rows = await db.select().from(users).where(linkedUserId ? and(eq(users.id, linkedUserId), managed) : managed);
	const discordIds = await getDiscordIds(db, rows.map((row) => row.id));
	return NextResponse.json({ accounts: rows.map((row) => ({ ...accountListItemFromUser(row), discordId: discordIds.get(row.id) ?? null })) });
}

export async function POST(request: Request) {
	const env = getEnv();
	const auth = await authenticateAdminApiKey(env, request, "accounts");
	if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	if (!(await canManageAdminAccounts(env))) return NextResponse.json({ error: "A Pro or Team license is required to manage accounts" }, { status: 403 });
	const parsed = createUserAccountSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	if (parsed.data.role === "admin" && !isPrimaryAdmin(auth.user)) {
		return NextResponse.json({ error: "Only the primary admin can create admin accounts" }, { status: 403 });
	}
	return createAccountResponse(env, auth.user, parsed.data);
}
