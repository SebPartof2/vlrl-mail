import { authFetch } from "@/lib/auth/client";
import type { DirectoryEntry, DirectoryResponse } from "@/lib/directory/types";

/** VLRL: the whole directory, or the entries matching `query`. */
export async function fetchDirectoryEntries(query: string): Promise<DirectoryEntry[]> {
	const params = new URLSearchParams(query ? { q: query } : {});
	const response = await authFetch(`/api/directory${params.size ? `?${params.toString()}` : ""}`);
	const data = (await response.json().catch(() => ({}))) as DirectoryResponse;
	if (!response.ok) throw new Error(data.error ?? "Unable to load the directory");
	return data.entries ?? [];
}

/** Entries split into the page's sections, each in name order (search results keep their ranking). */
export function groupDirectoryEntries(entries: DirectoryEntry[]) {
	return {
		people: entries.filter((entry) => entry.kind === "person"),
		roles: entries.filter((entry) => entry.kind === "role"),
		shared: entries.filter((entry) => entry.kind === "shared"),
	};
}
