import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getEnv } from "@/lib/cloudflare";
import { mailboxAliasBodySchema } from "@/lib/validators";
import { adminAliasAccess, createAlias, listMailboxAliases } from "@/lib/mailboxes/admin-aliases";
import type { AdminMailboxRouteParams } from "../types";

/** VLRL: list a managed mailbox's aliases (admin API key, `mailboxes` scope). */
export async function GET(request: Request, { params }: AdminMailboxRouteParams) {
	const env = getEnv();
	const db = getDb(env);
	const access = await adminAliasAccess(env, db, request, (await params).id);
	if (access.error) return access.error;
	return NextResponse.json({ aliases: await listMailboxAliases(db, access.mailbox.id) });
}

/** VLRL: add an alias (`{ domainId, localPart, label? }`, or `{ domainId, generate: true }` for a random masked one). */
export async function POST(request: Request, { params }: AdminMailboxRouteParams) {
	const env = getEnv();
	const db = getDb(env);
	const access = await adminAliasAccess(env, db, request, (await params).id);
	if (access.error) return access.error;
	const parsed = mailboxAliasBodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	return createAlias(access, parsed.data);
}
