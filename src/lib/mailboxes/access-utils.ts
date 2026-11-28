import type { AppDatabase } from "@/db";

// VLRL: mailbox sharing is always enabled.
export async function isTeamMailboxSharingEnabled(_db: AppDatabase): Promise<boolean> {
	return true;
}
