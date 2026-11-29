import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getEnv } from "@/lib/cloudflare";
import { updateMailboxAliasSchema } from "@/lib/validators";
import { adminAliasAccess, deleteAlias, updateAlias } from "@/lib/mailboxes/admin-aliases";

type AliasRouteParams = { params: Promise<{ id: string; aliasId: string }> };

const updateAliasBodySchema = updateMailboxAliasSchema.omit({ aliasId: true });

/** VLRL: relabel an alias or turn it off/on (`{ label?, enabled? }`). */
export async function PATCH(request: Request, { params }: AliasRouteParams) {
	const { id, aliasId } = await params;
	const env = getEnv();
	const db = getDb(env);
	const access = await adminAliasAccess(env, db, request, id);
	if (access.error) return access.error;
	const parsed = updateAliasBodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
	return updateAlias(access, aliasId, parsed.data);
}

/** VLRL: delete an alias and its Cloudflare routing rule. */
export async function DELETE(request: Request, { params }: AliasRouteParams) {
	const { id, aliasId } = await params;
	const env = getEnv();
	const db = getDb(env);
	const access = await adminAliasAccess(env, db, request, id);
	if (access.error) return access.error;
	return deleteAlias(access, aliasId);
}
