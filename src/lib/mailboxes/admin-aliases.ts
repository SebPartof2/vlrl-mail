import { and, eq, ne, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { AppDatabase } from "@/db";
import { domains, mailboxAliases, mailboxes, users } from "@/db/schema";
import { authenticateAdminApiKey } from "@/lib/api/admin-auth";
import { deleteEmailRoutingRuleForAddress, ensureEmailRoutingRuleToWorker } from "@/lib/cloudflare-api";
import { isReportAddressReserved } from "@/lib/deliverability/report-address";
import { normalizeRecipientLocalPart, parseRecipientAddress } from "@/lib/email/recipient-address";
import { newId } from "@/lib/ids";
import { getMailboxDomainAddresses } from "@/lib/mailboxes/domain-addresses";

/**
 * VLRL: alias management for the admin API (`mailboxes` scope), so the core system can add, relabel,
 * pause and remove addresses after an account exists. It mirrors the dashboard's
 * /api/mailboxes/[id]/aliases route (same conflict, reserved-address and Cloudflare routing rules)
 * but authorizes an admin API key instead of a session; that route is left unchanged so upstream
 * updates merge cleanly. Keep the two in step when either changes.
 */

type Access =
	| { error: NextResponse; env?: never; db?: never; mailbox?: never; ownerId?: never }
	| { error: null; env: CloudflareEnv; db: AppDatabase; mailbox: { id: string; domainId: string; localPart: string }; ownerId: string };

/** The key's owner may manage mailboxes it owns or that belong to accounts it created, like the other v1 mailbox routes. */
export async function adminAliasAccess(env: CloudflareEnv, db: AppDatabase, request: Request, mailboxId: string): Promise<Access> {
	const auth = await authenticateAdminApiKey(env, request, "mailboxes");
	if (!auth) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
	const [mailbox] = await db
		.select({ id: mailboxes.id, domainId: mailboxes.domainId, localPart: mailboxes.localPart })
		.from(mailboxes)
		.innerJoin(users, eq(mailboxes.userId, users.id))
		.where(and(eq(mailboxes.id, mailboxId), or(eq(users.id, auth.userId), eq(users.createdByUserId, auth.userId))))
		.limit(1);
	if (!mailbox) return { error: NextResponse.json({ error: "Mailbox not found" }, { status: 404 }) };
	return { error: null, env, db, mailbox, ownerId: auth.userId };
}

export function listMailboxAliases(db: AppDatabase, mailboxId: string) {
	return db
		.select({
			id: mailboxAliases.id,
			domainId: mailboxAliases.domainId,
			localPart: mailboxAliases.localPart,
			hostname: domains.hostname,
			label: mailboxAliases.label,
			enabled: mailboxAliases.enabled,
			masked: mailboxAliases.masked,
			createdAt: mailboxAliases.createdAt,
		})
		.from(mailboxAliases)
		.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
		.where(eq(mailboxAliases.mailboxId, mailboxId))
		.then((rows) => rows.map((row) => ({ ...row, address: `${row.localPart}@${row.hostname}` })));
}

// Masked addresses avoid characters that look alike when read aloud or copied.
const MASKED_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function generateMaskedLocalPart(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(10));
	return Array.from(bytes, (byte) => MASKED_ALPHABET[byte % MASKED_ALPHABET.length]).join("");
}

/** Another mailbox that receives this address through "Use all domains", which an alias would silently take over. */
async function findAllDomainsMailboxFor(db: AppDatabase, mailboxId: string, address: string) {
	const target = parseRecipientAddress(address)?.normalizedAddress;
	if (!target) return null;
	const candidates = await db
		.select({ id: mailboxes.id, domainId: mailboxes.domainId, localPart: mailboxes.localPart, useAllDomains: mailboxes.useAllDomains })
		.from(mailboxes)
		.where(and(eq(mailboxes.useAllDomains, true), ne(mailboxes.id, mailboxId)));
	for (const candidate of candidates) {
		const addresses = await getMailboxDomainAddresses(db, candidate);
		if (addresses.some((item) => parseRecipientAddress(item)?.normalizedAddress === target)) return candidate;
	}
	return null;
}

export type CreateAliasInput = { domainId: string; localPart?: string; label?: string; masked: boolean; generate: boolean };

/** Creates the alias and its Cloudflare routing rule; answers the HTTP response for either outcome. */
export async function createAlias(access: Extract<Access, { error: null }>, input: CreateAliasInput): Promise<NextResponse> {
	const { env, db, mailbox, ownerId } = access;
	const [domain] = await db
		.select({ id: domains.id, hostname: domains.hostname, zoneId: domains.zoneId, receivingProvider: domains.receivingProvider })
		.from(domains)
		.where(and(eq(domains.id, input.domainId), eq(domains.userId, ownerId), eq(domains.status, "active")))
		.limit(1);
	if (!domain) return NextResponse.json({ error: "Domain not found or not active", code: "domain_not_found" }, { status: 404 });

	// Routing matches normalized local parts, so conflicts must too: an alias
	// that only differs by dots or a +suffix would shadow or be shadowed.
	const [domainMailboxes, domainAliases] = await Promise.all([
		db.select({ localPart: mailboxes.localPart }).from(mailboxes).where(eq(mailboxes.domainId, domain.id)),
		db.select({ localPart: mailboxAliases.localPart }).from(mailboxAliases).where(eq(mailboxAliases.domainId, domain.id)),
	]);
	const takenMailboxParts = new Set(domainMailboxes.map((row) => normalizeRecipientLocalPart(row.localPart)));
	const takenAliasParts = new Set(domainAliases.map((row) => normalizeRecipientLocalPart(row.localPart)));
	async function addressTaken(localPart: string): Promise<"mailbox" | "alias" | null> {
		const normalized = normalizeRecipientLocalPart(localPart);
		if (takenMailboxParts.has(normalized)) return "mailbox";
		if (takenAliasParts.has(normalized)) return "alias";
		if (await findAllDomainsMailboxFor(db, mailbox.id, `${localPart}@${domain.hostname}`)) return "mailbox";
		return null;
	}

	if (!input.generate && await isReportAddressReserved(env, domain.id, String(input.localPart))) {
		return NextResponse.json({ error: "This address is reserved for DMARC reports", code: "address_reserved" }, { status: 409 });
	}

	const candidates = input.generate ? Array.from({ length: 5 }, generateMaskedLocalPart) : [input.localPart as string];
	let created: { id: string; localPart: string } | null = null;
	let conflict: "mailbox" | "alias" | null = null;
	for (const localPart of candidates) {
		const taken = await addressTaken(localPart);
		if (taken) {
			conflict = taken;
			continue;
		}
		const inserted = await db
			.insert(mailboxAliases)
			.values({ id: newId("als"), mailboxId: mailbox.id, domainId: domain.id, localPart, label: input.label || null, masked: input.generate || input.masked })
			.onConflictDoNothing()
			.returning({ id: mailboxAliases.id });
		if (inserted.length > 0) {
			created = { id: inserted[0].id, localPart };
			break;
		}
		conflict = "alias";
	}
	if (!created) {
		const error = input.generate
			? "Could not allocate an address, please try again"
			: conflict === "mailbox" ? "A mailbox already uses this address" : "An alias already uses this address";
		return NextResponse.json({ error, code: "address_taken" }, { status: 409 });
	}

	// Worker routes only matter when Cloudflare receives this domain's mail.
	if (domain.receivingProvider === "cloudflare") {
		try {
			await ensureEmailRoutingRuleToWorker(env, domain.zoneId, `${created.localPart}@${domain.hostname}`);
		} catch (error) {
			console.error("ensureEmailRoutingRuleToWorker", error);
			await db.delete(mailboxAliases).where(eq(mailboxAliases.id, created.id));
			return NextResponse.json({ error: "Failed to create the Cloudflare Email Routing rule for this alias. Please try again.", code: "routing_failed" }, { status: 502 });
		}
	}

	const aliases = await listMailboxAliases(db, mailbox.id);
	return NextResponse.json({ alias: aliases.find((alias) => alias.id === created.id), aliases }, { status: 201 });
}

async function findAlias(db: AppDatabase, mailboxId: string, aliasId: string) {
	const [alias] = await db
		.select({
			id: mailboxAliases.id,
			localPart: mailboxAliases.localPart,
			hostname: domains.hostname,
			zoneId: domains.zoneId,
			receivingProvider: domains.receivingProvider,
		})
		.from(mailboxAliases)
		.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
		.where(and(eq(mailboxAliases.id, aliasId), eq(mailboxAliases.mailboxId, mailboxId)))
		.limit(1);
	return alias ?? null;
}

/** Relabels an alias or turns it off and on. Off keeps the address reserved but stops its mail. */
export async function updateAlias(access: Extract<Access, { error: null }>, aliasId: string, input: { label?: string | null; enabled?: boolean }): Promise<NextResponse> {
	const { env, db, mailbox } = access;
	const alias = await findAlias(db, mailbox.id, aliasId);
	if (!alias) return NextResponse.json({ error: "Alias not found" }, { status: 404 });
	const updates: Partial<{ label: string | null; enabled: boolean }> = {};
	if (input.label !== undefined) updates.label = input.label || null;
	if (input.enabled !== undefined) updates.enabled = input.enabled;
	if (Object.keys(updates).length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
	if (updates.enabled === true && alias.receivingProvider === "cloudflare") {
		// Re-enabling must restore delivery too: the Cloudflare rule has to exist before mail is accepted again.
		try {
			await ensureEmailRoutingRuleToWorker(env, alias.zoneId, `${alias.localPart}@${alias.hostname}`);
		} catch (error) {
			console.error("ensureEmailRoutingRuleToWorker", error);
			return NextResponse.json({ error: "Failed to restore the Cloudflare Email Routing rule for this alias. Please try again.", code: "routing_failed" }, { status: 502 });
		}
	}
	await db.update(mailboxAliases).set(updates).where(eq(mailboxAliases.id, alias.id));
	const aliases = await listMailboxAliases(db, mailbox.id);
	return NextResponse.json({ alias: aliases.find((item) => item.id === alias.id), aliases });
}

/** Removes an alias and, unless another mailbox still receives the address, its Cloudflare routing rule. */
export async function deleteAlias(access: Extract<Access, { error: null }>, aliasId: string): Promise<NextResponse> {
	const { env, db, mailbox } = access;
	const alias = await findAlias(db, mailbox.id, aliasId);
	if (!alias) return NextResponse.json({ error: "Alias not found" }, { status: 404 });
	// Keep the rule when the address still resolves through another mailbox's "Use all domains".
	const [stillReceived] = await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(and(eq(mailboxes.localPart, alias.localPart), eq(mailboxes.useAllDomains, true), eq(mailboxes.disabled, false), ne(mailboxes.id, mailbox.id)))
		.limit(1);
	if (!stillReceived && alias.receivingProvider === "cloudflare") {
		try {
			await deleteEmailRoutingRuleForAddress(env, alias.zoneId, `${alias.localPart}@${alias.hostname}`);
		} catch (error) {
			console.error("deleteEmailRoutingRuleForAddress", error);
			return NextResponse.json({ error: "Failed to remove the Cloudflare Email Routing rule for this alias. Please try again.", code: "routing_failed" }, { status: 502 });
		}
	}
	await db.delete(mailboxAliases).where(eq(mailboxAliases.id, alias.id));
	return NextResponse.json({ ok: true, aliases: await listMailboxAliases(db, mailbox.id) });
}
