import { authPageMetadata } from "../auth-metadata";
import { DiscordCompleteClient } from "./discord-complete-client";

export const dynamic = "force-dynamic";

export const generateMetadata = () => authPageMetadata("auth.signIn");

/** VLRL: where the Discord callback lands; syncs the web client's session token, then opens the inbox. */
export default function DiscordCompletePage() {
	return <DiscordCompleteClient />;
}
