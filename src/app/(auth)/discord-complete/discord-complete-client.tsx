"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLanguage } from "@/components/language-provider";
import { DISCORD_SESSION_PATH } from "@/lib/auth/discord-utils";
import { persistAuthSession } from "@/lib/auth/client";

/**
 * The web client sends its stored session token as a bearer header ahead of the cookie. A Discord sign-in
 * arrives by redirect, so the stored token may still belong to the previous account (or be stale): fetch the
 * new session's token and store it, as the password form does, before opening the inbox.
 */
export function DiscordCompleteClient() {
	const { t } = useLanguage();
	const router = useRouter();
	const started = useRef(false);

	useEffect(() => {
		if (started.current) return;
		started.current = true;
		// Plain fetch on purpose: authFetch would send the old bearer token and redirect on a 401.
		void fetch(DISCORD_SESSION_PATH, { method: "POST", credentials: "same-origin" })
			.then(async (response) => {
				const data = await persistAuthSession(response);
				router.replace(response.ok ? (data.redirect ?? "/inbox") : "/login?discord=failed");
				router.refresh();
			})
			.catch(() => router.replace("/login?discord=failed"));
	}, [router]);

	return (
		<main className="flex min-h-screen items-center justify-center text-sm text-neutral-500" aria-live="polite">
			{t("auth.signingIn")}
		</main>
	);
}
