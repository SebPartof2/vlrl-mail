"use client";

import { ContactAvatar } from "@/components/contacts/contact-avatar";
import { useLanguage } from "@/components/language-provider";
import { cn } from "@/lib/utils";
import type { ContactSuggestion, RecipientSuggestionsProps } from "./recipient-suggestions-types";

/**
 * Contact suggestions under a To/Cc/Bcc field. Rendered as a listbox the parent
 * input owns; options keep focus on the input by preventing mousedown.
 */
export function RecipientSuggestions({
	id,
	mailboxId,
	suggestions,
	activeIndex,
	onPick,
	onHover,
}: RecipientSuggestionsProps) {
	const { t } = useLanguage();
	/** VLRL: the line under the name; directory role and shared addresses say what they are. */
	function detail(suggestion: ContactSuggestion): string | null {
		const kind = suggestion.directory?.kind;
		if (kind === "role" && suggestion.directory?.ownerName) return `${suggestion.email} · ${t("directory.goesTo", { name: suggestion.directory.ownerName })}`;
		if (kind === "shared") return `${suggestion.email} · ${t("directory.sharedMailbox")}`;
		return suggestion.displayName ? suggestion.email : null;
	}
	return (
		<ul
			id={`${id}-suggestions`}
			role="listbox"
			className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-neutral-200 bg-white py-1 shadow-lg"
		>
			{suggestions.map((suggestion, index) => (
				<li
					key={suggestion.email}
					id={`${id}-suggestion-${index}`}
					role="option"
					aria-selected={index === activeIndex}
					onMouseDown={(event) => {
						event.preventDefault();
						onPick(suggestion);
					}}
					onMouseEnter={() => onHover(index)}
					className={cn(
						"flex cursor-pointer items-center gap-2.5 px-3 py-2 text-left",
						index === activeIndex ? "bg-blue-50" : "hover:bg-neutral-50",
					)}
				>
					<ContactAvatar
						mailboxId={mailboxId}
						address={suggestion.email}
						name={suggestion.displayName ?? ""}
						hasManagedAvatar={suggestion.hasAvatar}
						className="h-7 w-7 text-xs"
					/>
					<span className="min-w-0 flex-1">
						<span className="flex items-center gap-1.5 text-sm text-neutral-900">
							<span className="truncate">{suggestion.displayName ?? suggestion.email}</span>
							{suggestion.directory && (
								<span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
									{t("directory.badge")}
								</span>
							)}
						</span>
						{detail(suggestion) && (
							<span className="block truncate text-xs text-neutral-500">{detail(suggestion)}</span>
						)}
					</span>
				</li>
			))}
		</ul>
	);
}
