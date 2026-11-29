import { and, eq, inArray, ne } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { userDiscordLinks } from "@/db/schema";
import { isMissingTableError, isUniqueConstraintError } from "@/lib/database-errors";

/**
 * VLRL: reads and writes `user_discord_links`. Every caller must cope with the table not existing yet
 * (a deploy before its migration): reads report "no link", writes throw DiscordLinksUnavailableError.
 */
export class DiscordLinksUnavailableError extends Error {
	constructor() {
		super("Apply the pending database migrations to use Discord sign-in");
	}
}

/** Thrown when the Discord id is already linked to a different account. */
export class DiscordIdTakenError extends Error {
	constructor() {
		super("This Discord account is already linked to another account");
	}
}

async function tolerant<T>(read: () => Promise<T>, fallback: T): Promise<T> {
	try {
		return await read();
	} catch (error) {
		if (isMissingTableError(error)) return fallback;
		throw error;
	}
}

export async function findUserIdByDiscordId(db: AppDatabase, discordId: string): Promise<string | null> {
	return tolerant(async () => {
		const [row] = await db.select({ userId: userDiscordLinks.userId }).from(userDiscordLinks).where(eq(userDiscordLinks.discordId, discordId)).limit(1);
		return row?.userId ?? null;
	}, null);
}

export async function getDiscordId(db: AppDatabase, userId: string): Promise<string | null> {
	return tolerant(async () => {
		const [row] = await db.select({ discordId: userDiscordLinks.discordId }).from(userDiscordLinks).where(eq(userDiscordLinks.userId, userId)).limit(1);
		return row?.discordId ?? null;
	}, null);
}

/** Discord ids by user id, for listing accounts. Chunked under D1's 100 bound parameters. */
export async function getDiscordIds(db: AppDatabase, userIds: string[]): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	for (let index = 0; index < userIds.length; index += 90) {
		const chunk = userIds.slice(index, index + 90);
		const rows = await tolerant(
			() => db.select({ userId: userDiscordLinks.userId, discordId: userDiscordLinks.discordId }).from(userDiscordLinks).where(inArray(userDiscordLinks.userId, chunk)),
			[] as { userId: string; discordId: string }[],
		);
		for (const row of rows) result.set(row.userId, row.discordId);
	}
	return result;
}

/** Throws DiscordIdTakenError when another account holds the id, DiscordLinksUnavailableError before the migration. */
export async function assertDiscordIdAvailable(db: AppDatabase, discordId: string, exceptUserId?: string): Promise<void> {
	let taken: unknown;
	try {
		[taken] = await db
			.select({ userId: userDiscordLinks.userId })
			.from(userDiscordLinks)
			.where(exceptUserId ? and(eq(userDiscordLinks.discordId, discordId), ne(userDiscordLinks.userId, exceptUserId)) : eq(userDiscordLinks.discordId, discordId))
			.limit(1);
	} catch (error) {
		if (isMissingTableError(error)) throw new DiscordLinksUnavailableError();
		throw error;
	}
	if (taken) throw new DiscordIdTakenError();
}

/** The statement that links a new account, for the account-creation batch. */
export function linkDiscordIdStatement(db: AppDatabase, userId: string, discordId: string) {
	return db.insert(userDiscordLinks).values({ userId, discordId });
}

/** Links (or relinks) an account to a Discord id, or removes the link when discordId is null. */
export async function setDiscordId(db: AppDatabase, userId: string, discordId: string | null): Promise<void> {
	try {
		if (discordId === null) {
			await db.delete(userDiscordLinks).where(eq(userDiscordLinks.userId, userId));
			return;
		}
		await db.insert(userDiscordLinks).values({ userId, discordId }).onConflictDoUpdate({
			target: userDiscordLinks.userId,
			set: { discordId, createdAt: new Date() },
		});
	} catch (error) {
		if (isMissingTableError(error)) throw new DiscordLinksUnavailableError();
		// Another request linked the same id between the availability check and this write.
		if (isUniqueConstraintError(error)) throw new DiscordIdTakenError();
		throw error;
	}
}
