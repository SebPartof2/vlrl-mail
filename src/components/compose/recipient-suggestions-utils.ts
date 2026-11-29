import { authFetch } from "@/lib/auth/client";
import { formatEmailAddress, getEmailAddress } from "@/lib/email/address";
import type { DirectoryEntry, DirectoryResponse } from "@/lib/directory/types";
import type { ContactSuggestion, ContactSuggestionsResponse } from "./recipient-suggestions-types";

export const CONTACT_SUGGESTIONS_LIMIT = 8;

async function fetchContacts(mailboxId: string, query: string): Promise<ContactSuggestion[]> {
	const params = new URLSearchParams({ mailboxId, q: query, limit: String(CONTACT_SUGGESTIONS_LIMIT) });
	const response = await authFetch(`/api/contacts?${params.toString()}`);
	if (!response.ok) return [];
	const data = (await response.json()) as ContactSuggestionsResponse;
	return data.contacts ?? [];
}

/** VLRL: matches from the staff directory. A failure just means no directory suggestions. */
async function fetchDirectory(query: string): Promise<DirectoryEntry[]> {
	const params = new URLSearchParams({ q: query, limit: String(CONTACT_SUGGESTIONS_LIMIT) });
	const response = await authFetch(`/api/directory?${params.toString()}`, { redirectOnUnauthorized: false });
	if (!response.ok) return [];
	const data = (await response.json()) as DirectoryResponse;
	return data.entries ?? [];
}

export async function fetchContactSuggestions(
	mailboxId: string,
	query: string,
): Promise<ContactSuggestion[]> {
	const [directory, contacts] = await Promise.all([fetchDirectory(query).catch(() => []), fetchContacts(mailboxId, query)]);
	return mergeDirectorySuggestions(directory, contacts);
}

/**
 * VLRL: staff directory matches first, then the user's own contacts, one entry per address, up to the
 * suggestion limit. A directory address the user blocked in their contacts stays blocked (and is hidden).
 */
export function mergeDirectorySuggestions(directory: DirectoryEntry[], contacts: ContactSuggestion[]): ContactSuggestion[] {
	const blocked = new Set(contacts.filter((contact) => contact.blocked).map((contact) => contact.email.toLowerCase()));
	const withPhoto = new Set(contacts.filter((contact) => contact.hasAvatar).map((contact) => contact.email.toLowerCase()));
	const staff: ContactSuggestion[] = directory.map((entry) => ({
		email: entry.email,
		displayName: entry.displayName,
		hasAvatar: entry.hasAvatar || withPhoto.has(entry.email.toLowerCase()),
		blocked: blocked.has(entry.email.toLowerCase()),
		directory: { kind: entry.kind },
	}));
	const seen = new Set<string>();
	return [...staff, ...contacts]
		.filter((suggestion) => {
			const key = suggestion.email.toLowerCase();
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, CONTACT_SUGGESTIONS_LIMIT);
}

/**
 * Suggestions worth showing for the current draft. Blocked contacts and
 * addresses already in the chips never appear; the list keeps its order
 * (VLRL: staff directory first, then contacts alphabetically).
 */
export function filterContactSuggestions(
	suggestions: ContactSuggestion[],
	selected: string[],
): ContactSuggestion[] {
	const picked = new Set(selected.map((entry) => getEmailAddress(entry).toLowerCase()));
	const seen = new Set<string>();
	return suggestions.filter((suggestion) => {
		const email = suggestion.email.toLowerCase();
		if (suggestion.blocked || picked.has(email) || seen.has(email)) return false;
		seen.add(email);
		return true;
	});
}

/** What picking a suggestion puts into the chip list: `"Name" <email>` or the bare address. */
export function formatContactSuggestion(suggestion: ContactSuggestion): string {
	return formatEmailAddress(suggestion.email, suggestion.displayName);
}
