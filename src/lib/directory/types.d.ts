/**
 * VLRL: one address in the staff directory.
 * - `person`: an account's own mailbox address.
 * - `role`: an alias on an account's mailbox (for example stewards@), named by its label.
 * - `shared`: a shared mailbox.
 */
export type DirectoryEntry = {
	email: string;
	displayName: string;
	kind: "person" | "role" | "shared";
	/** For a role address, whose mailbox receives it. */
	ownerName: string | null;
};

export type DirectoryResponse = {
	entries?: DirectoryEntry[];
	error?: string;
};
