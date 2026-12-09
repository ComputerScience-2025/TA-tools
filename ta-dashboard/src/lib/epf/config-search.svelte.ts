/**
 * Find and replace state for the config editor.
 *
 * The editor is a module singleton, so the find bar survives tab switches like
 * the document does. Matching itself lives in `config-search.ts` (pure and
 * tested); this store only owns the bar's transient input and the actions that
 * write to the document. DOM work stays in the route components.
 */

import {
	collectSearchableConfigStrings,
	findConfigValueMatches
} from "$epf/util/config-search.ts";
import type { ConfigValueMatch } from "$epf/util/config-search.ts";

import { configEditor, configFormDescriptor } from "./config-editor.svelte.ts";

export class ConfigSearch {
	open = $state(false);
	replaceOpen = $state(false);
	query = $state("");
	replacement = $state("");
	matchCase = $state(false);
	wholeWord = $state(false);
	index = $state(0);
	/** Result line shown in the bar ("Replaced 3 occurrences."). */
	status = $state("");
	/** Bumped when the bar should take focus even if it is already open. */
	focusToken = $state(0);

	matches = $derived.by((): ConfigValueMatch[] => {
		void configEditor.revision;
		const descriptor = configFormDescriptor;
		if (descriptor === null || this.query.length === 0) {
			return [];
		}
		return findConfigValueMatches(configEditor.raw, descriptor, {
			query: this.query,
			matchCase: this.matchCase,
			wholeWord: this.wholeWord
		});
	});

	get total(): number {
		return this.matches.length;
	}

	get activeIndex(): number {
		if (this.matches.length === 0) {
			return -1;
		}
		return Math.min(Math.max(this.index, 0), this.matches.length - 1);
	}

	get activeMatch(): ConfigValueMatch | null {
		const index = this.activeIndex;
		return index < 0 ? null : this.matches[index] ?? null;
	}

	openFind(withReplace = false): void {
		this.open = true;
		this.replaceOpen = this.replaceOpen || withReplace;
		this.status = "";
		this.focusToken += 1;
	}

	close(): void {
		this.open = false;
		this.status = "";
	}

	toggleReplace(): void {
		this.replaceOpen = !this.replaceOpen;
	}

	setQuery(value: string): void {
		this.query = value;
		this.index = 0;
		this.status = "";
	}

	setReplacement(value: string): void {
		this.replacement = value;
		this.status = "";
	}

	setMatchCase(value: boolean): void {
		this.matchCase = value;
		this.index = 0;
		this.status = "";
	}

	setWholeWord(value: boolean): void {
		this.wholeWord = value;
		this.index = 0;
		this.status = "";
	}

	step(offset: -1 | 1): void {
		const count = this.matches.length;
		if (count === 0) {
			return;
		}
		const current = this.activeIndex < 0 ? 0 : this.activeIndex;
		this.index = ((current + offset) % count + count) % count;
		this.status = "";
	}

	/** Replace the active occurrence and move to the next one. */
	replaceActive(): void {
		const match = this.activeMatch;
		if (match === null) {
			return;
		}
		const result = configEditor.applyValueMatches([match], this.replacement);
		if (result.occurrences === 0) {
			this.status = "That value changed since the search. Nothing was replaced.";
			return;
		}
		this.index = this.nextIndexAfter(match, this.replacement);
		this.status = describeReplace(result.occurrences);
	}

	/** Replace every current match, after confirmation. */
	replaceAll(): void {
		const matches = this.matches;
		if (matches.length === 0) {
			return;
		}
		const fields = new Set(matches.map((match) => JSON.stringify(match.path))).size;
		const occurrencesLabel = matches.length === 1 ? "1 occurrence" : `${matches.length} occurrences`;
		const fieldsLabel = fields === 1 ? "1 field" : `${fields} fields`;
		if (globalThis.confirm(`Replace ${occurrencesLabel} in ${fieldsLabel}?`) !== true) {
			return;
		}
		const result = configEditor.applyValueMatches(matches, this.replacement);
		this.index = 0;
		if (result.occurrences === 0) {
			this.status = "The values changed since the search. Nothing was replaced.";
			return;
		}
		this.status = describeReplace(result.occurrences);
	}

	/**
	 * Index of the first match after the replaced text, wrapping to the first
	 * match when the replacement was the last one. Keeps Replace from stepping
	 * backwards when the replacement itself contains the query.
	 */
	private nextIndexAfter(match: ConfigValueMatch, replacement: string): number {
		const descriptor = configFormDescriptor;
		if (descriptor === null) {
			return 0;
		}
		const order = new Map<string, number>();
		collectSearchableConfigStrings(configEditor.raw, descriptor).forEach((entry, index) => {
			order.set(JSON.stringify(entry.path), index);
		});
		const replacedField = order.get(JSON.stringify(match.path)) ?? -1;
		const end = match.start + replacement.length;
		const next = this.matches.findIndex((candidate) => {
			const field = order.get(JSON.stringify(candidate.path)) ?? -1;
			return field > replacedField || (field === replacedField && candidate.start >= end);
		});
		return next < 0 ? 0 : next;
	}
}

function describeReplace(occurrences: number): string {
	return occurrences === 1 ? "Replaced 1 occurrence." : `Replaced ${occurrences} occurrences.`;
}

export const configSearch = new ConfigSearch();
