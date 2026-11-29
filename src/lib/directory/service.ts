import { and, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { domains, mailboxAliases, mailboxes, users } from "@/db/schema";
import { searchDirectory } from "./directory-utils";
import type { DirectoryEntry } from "./types";

/**
 * VLRL: every address staff can write to inside VLRL Mail: each active account's mailbox, the role aliases on
 * those mailboxes and shared mailboxes. Left out: suspended or deleted accounts, disabled mailboxes, paused
 * aliases, masked (random) aliases, which exist to hide who is behind them, and domains that are not active.
 */
export async function loadDirectory(db: AppDatabase): Promise<DirectoryEntry[]> {
	const activeMailbox = and(
		eq(mailboxes.disabled, false),
		eq(users.disabled, false),
		isNull(users.deletedAt),
		eq(domains.status, "active"),
	);
	const [boxes, aliases] = await Promise.all([
		db
			.select({
				localPart: mailboxes.localPart,
				displayName: mailboxes.displayName,
				type: mailboxes.type,
				hostname: domains.hostname,
				userName: users.name,
			})
			.from(mailboxes)
			.innerJoin(users, eq(mailboxes.userId, users.id))
			.innerJoin(domains, eq(mailboxes.domainId, domains.id))
			.where(activeMailbox),
		db
			.select({
				localPart: mailboxAliases.localPart,
				label: mailboxAliases.label,
				hostname: domains.hostname,
				mailboxDisplayName: mailboxes.displayName,
				userName: users.name,
			})
			.from(mailboxAliases)
			.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
			.innerJoin(mailboxes, eq(mailboxAliases.mailboxId, mailboxes.id))
			.innerJoin(users, eq(mailboxes.userId, users.id))
			// The alias's own domain must be active; the mailbox's account must be active too.
			.where(and(eq(mailboxAliases.enabled, true), eq(mailboxAliases.masked, false), eq(mailboxes.disabled, false), eq(users.disabled, false), isNull(users.deletedAt), eq(domains.status, "active"))),
	]);

	const entries: DirectoryEntry[] = boxes.map((box) => {
		const email = `${box.localPart}@${box.hostname}`;
		return box.type === "shared"
			? { email, displayName: box.displayName?.trim() || box.localPart, kind: "shared", ownerName: null }
			: { email, displayName: box.displayName?.trim() || box.userName, kind: "person", ownerName: null };
	});
	for (const alias of aliases) {
		const ownerName = alias.mailboxDisplayName?.trim() || alias.userName;
		entries.push({
			email: `${alias.localPart}@${alias.hostname}`,
			displayName: alias.label?.trim() || alias.localPart,
			kind: "role",
			ownerName,
		});
	}
	return entries;
}

export async function queryDirectory(db: AppDatabase, query: string, limit: number): Promise<DirectoryEntry[]> {
	return searchDirectory(await loadDirectory(db), query, limit);
}
