"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MailSend01, Search, UsersRound } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { useCompose } from "@/components/compose/compose-context";
import { ContactAvatar } from "@/components/contacts/contact-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { List, ListRow } from "@/components/ui/list";
import { Tooltip } from "@/components/ui/tooltip";
import { SectionRowSkeleton } from "@/components/page-skeletons";
import { formatEmailAddress } from "@/lib/email/address";
import type { DirectoryEntry } from "@/lib/directory/types";
import { fetchDirectoryEntries, groupDirectoryEntries } from "./directory-page-utils";

const SEARCH_DEBOUNCE_MS = 250;

/** VLRL: every staff member, role address and shared mailbox in VLRL Mail, with a button to write to each. */
export function DirectoryPage() {
	const { t } = useLanguage();
	const { openComposer } = useCompose();
	const [input, setInput] = useState("");
	const [query, setQuery] = useState("");

	useEffect(() => {
		const timer = setTimeout(() => setQuery(input.trim()), SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [input]);

	const directory = useQuery({ queryKey: ["directory", query], queryFn: () => fetchDirectoryEntries(query) });
	const entries = directory.data ?? [];
	const groups = groupDirectoryEntries(entries);
	const sections = [
		{ key: "people", title: t("directory.people"), items: groups.people },
		{ key: "roles", title: t("directory.roles"), items: groups.roles },
		{ key: "shared", title: t("directory.shared"), items: groups.shared },
	].filter((section) => section.items.length > 0);

	function write(entry: DirectoryEntry) {
		openComposer({ to: [formatEmailAddress(entry.email, entry.displayName)] });
	}

	function detail(entry: DirectoryEntry): string {
		if (entry.kind === "role" && entry.ownerName) return `${entry.email} · ${t("directory.goesTo", { name: entry.ownerName })}`;
		return entry.email;
	}

	return (
		<div className="px-6 py-10 lg:px-12">
			<div className="w-full max-w-3xl space-y-6">
				<div>
					<h1 className="text-2xl font-medium md:text-3xl">{t("directory.title")}</h1>
					<p className="mt-2 text-sm text-neutral-500">{t("directory.description")}</p>
				</div>

				<div className="relative">
					<Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
					<Input
						type="search"
						value={input}
						onChange={(event) => setInput(event.target.value)}
						placeholder={t("directory.search")}
						aria-label={t("directory.search")}
						className="bg-white pl-9"
					/>
				</div>

				{directory.isLoading && <SectionRowSkeleton />}
				{directory.isError && (
					<p role="alert" className="rounded-2xl bg-white px-5 py-4 text-sm text-red-600">
						{t("directory.loadFailed")}
					</p>
				)}
				{!directory.isLoading && !directory.isError && entries.length === 0 && (
					<div className="flex flex-col items-center gap-2 rounded-2xl bg-white px-5 py-12 text-center">
						<UsersRound className="h-8 w-8 text-neutral-300" />
						<p className="text-sm font-medium text-neutral-700">{query ? t("directory.emptySearch") : t("directory.empty")}</p>
					</div>
				)}

				{sections.map((section) => (
					<section key={section.key} className="space-y-3" aria-label={section.title}>
						<h2 className="text-xs font-medium uppercase text-neutral-500">{section.title}</h2>
						<List>
							{section.items.map((entry) => (
								<ListRow key={entry.email} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-4 transition-colors hover:bg-blue-50/40">
									<ContactAvatar mailboxId="" address={entry.email} name={entry.displayName} />
									<div className="min-w-0">
										<p className="truncate text-sm font-semibold text-neutral-900">{entry.displayName}</p>
										<p className="truncate text-sm text-neutral-500">{detail(entry)}</p>
									</div>
									<Tooltip label={t("contacts.sendEmail", { name: entry.displayName })}>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => write(entry)}
											aria-label={t("contacts.sendEmail", { name: entry.displayName })}
										>
											<MailSend01 className="h-4 w-4" />
										</Button>
									</Tooltip>
								</ListRow>
							))}
						</List>
					</section>
				))}
			</div>
		</div>
	);
}
