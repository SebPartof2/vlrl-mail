import type { DirectoryEntry } from "./types";

/**
 * VLRL: pure helpers for the staff directory. The directory is small (a league's staff), so the service loads
 * every active address once and these rank and filter in memory, which also keeps the SQL portable.
 */

export const DIRECTORY_MAX_LIMIT = 1000;
export const DIRECTORY_SUGGESTION_LIMIT = 8;

export function parseDirectoryLimit(value: string | null): number {
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed < 1) return DIRECTORY_MAX_LIMIT;
	return Math.min(Math.floor(parsed), DIRECTORY_MAX_LIMIT);
}

function searchableParts(entry: DirectoryEntry): string[] {
	const [localPart] = entry.email.split("@");
	// Only what the entry shows: its name and address.
	return [entry.email, localPart, entry.displayName].map((part) => part.toLowerCase());
}

/** 0 = a name or address starts with the query, 1 = a word in a name starts with it, 2 = it appears anywhere, null = no match. */
export function directoryMatchRank(entry: DirectoryEntry, query: string): number | null {
	const needle = query.trim().toLowerCase();
	if (!needle) return 2;
	const parts = searchableParts(entry);
	if (parts.some((part) => part.startsWith(needle))) return 0;
	if (parts.some((part) => part.split(/[\s._-]+/).some((word) => word.startsWith(needle)))) return 1;
	if (parts.some((part) => part.includes(needle))) return 2;
	return null;
}

const KIND_ORDER: Record<DirectoryEntry["kind"], number> = { person: 0, role: 1, shared: 2 };

/** Matching entries, best match first, then people before role and shared addresses, then by name. */
export function searchDirectory(entries: DirectoryEntry[], query: string, limit: number): DirectoryEntry[] {
	const seen = new Set<string>();
	return entries
		.map((entry) => ({ entry, rank: directoryMatchRank(entry, query) }))
		.filter((item): item is { entry: DirectoryEntry; rank: number } => item.rank !== null)
		.sort((a, b) =>
			a.rank - b.rank
			|| KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind]
			|| a.entry.displayName.localeCompare(b.entry.displayName, undefined, { sensitivity: "base" })
			|| a.entry.email.localeCompare(b.entry.email))
		.map((item) => item.entry)
		.filter((entry) => {
			const key = entry.email.toLowerCase();
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, limit);
}
