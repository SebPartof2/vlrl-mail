import { and, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { domains, mailboxAliases, mailboxes, users } from "@/db/schema";
import { normalizeEmailAddress } from "@/lib/email/address";
import { searchDirectory } from "./directory-utils";
import type { DirectoryEntry } from "./types";

type DirectoryRow = Omit<DirectoryEntry, "hasAvatar"> & { avatarKey: string | null };

/**
 * VLRL: every address staff can write to inside VLRL Mail: each active account's mailbox, the role aliases on
 * those mailboxes and shared mailboxes. Left out: suspended or deleted accounts, disabled mailboxes, paused
 * aliases, masked (random) aliases, which exist to hide who is behind them, and domains that are not active.
 * People and role addresses carry their account's profile picture; shared mailboxes carry none.
 */
async function loadDirectoryRows(db: AppDatabase): Promise<DirectoryRow[]> {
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
				avatarKey: users.avatarKey,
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
				mailboxType: mailboxes.type,
				mailboxDisplayName: mailboxes.displayName,
				userName: users.name,
				avatarKey: users.avatarKey,
			})
			.from(mailboxAliases)
			.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
			.innerJoin(mailboxes, eq(mailboxAliases.mailboxId, mailboxes.id))
			.innerJoin(users, eq(mailboxes.userId, users.id))
			// The alias's own domain must be active; the mailbox's account must be active too.
			.where(and(eq(mailboxAliases.enabled, true), eq(mailboxAliases.masked, false), eq(mailboxes.disabled, false), eq(users.disabled, false), isNull(users.deletedAt), eq(domains.status, "active"))),
	]);

	const rows: DirectoryRow[] = boxes.map((box) => {
		const email = `${box.localPart}@${box.hostname}`;
		return box.type === "shared"
			? { email, displayName: box.displayName?.trim() || box.localPart, kind: "shared", avatarKey: null }
			: { email, displayName: box.displayName?.trim() || box.userName, kind: "person", avatarKey: box.avatarKey };
	});
	// Like Google: an alias shows a name and its address. The label names a role address; without one it is the owner's.
	for (const alias of aliases) {
		rows.push({
			email: `${alias.localPart}@${alias.hostname}`,
			displayName: alias.label?.trim() || alias.mailboxDisplayName?.trim() || alias.userName,
			kind: "role",
			// An alias of a shared mailbox is not one person, so it shows no one's picture.
			avatarKey: alias.mailboxType === "shared" ? null : alias.avatarKey,
		});
	}
	return rows;
}

export async function loadDirectory(db: AppDatabase): Promise<DirectoryEntry[]> {
	return (await loadDirectoryRows(db)).map(({ avatarKey, ...entry }) => ({ ...entry, hasAvatar: !!avatarKey }));
}

export async function queryDirectory(db: AppDatabase, query: string, limit: number): Promise<DirectoryEntry[]> {
	return searchDirectory(await loadDirectory(db), query, limit);
}

/**
 * VLRL: staff profile pictures are shared with every signed-in staff member. Maps each staff address (an active
 * account's own mailbox or one of its role aliases, by the directory's rules) to that account's picture.
 */
export async function getStaffAvatarKeys(db: AppDatabase): Promise<Map<string, string>> {
	const keys = new Map<string, string>();
	for (const row of await loadDirectoryRows(db)) {
		if (row.avatarKey) keys.set(normalizeEmailAddress(row.email), row.avatarKey);
	}
	return keys;
}
