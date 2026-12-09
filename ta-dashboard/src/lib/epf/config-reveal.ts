/**
 * Reveal a config form control from a config path.
 *
 * Validation issues and search matches both point at a path, not at a DOM
 * node. This module owns the shared steps: find the control by its stable id,
 * open the `<details>` sections above it, scroll it into view, and (when asked)
 * focus it so its caret is usable.
 */

import { pathKey } from "./config-model.ts";

import type { ConfigPath } from "$epf/util/config-object.ts";

const HIGHLIGHT_CLASS = "config-search-hit";

export type RevealOptions = {
	/** Move keyboard focus into the control. */
	focus?: boolean;
	/** Select this range of the control's text after focusing it. */
	select?: { start: number; length: number } | null;
};

let highlighted: Element | null = null;

/** The DOM id the form gives the control at this path. */
export function configFieldID(path: ConfigPath): string {
	return `config-field-${pathKey(path)}`;
}

/** Open ancestor details, scroll to the control and focus it when requested. */
export function revealConfigField(path: ConfigPath, options: RevealOptions = {}): boolean {
	const element = document.getElementById(configFieldID(path));
	if (element === null) {
		return false;
	}
	openAncestorDetails(element);
	element.scrollIntoView({ block: "center" });
	if (options.focus !== true) {
		return true;
	}
	focusControl(element, options.select ?? null);
	return true;
}

/**
 * Mark the field containing a search match without moving focus.
 *
 * The search bar keeps the keyboard, so the active match is shown by an outline
 * around its field and by scrolling it into view. Only one field is marked at
 * a time.
 */
export function highlightConfigField(path: ConfigPath): boolean {
	clearConfigFieldHighlight();
	const element = document.getElementById(configFieldID(path));
	if (element === null) {
		return false;
	}
	openAncestorDetails(element);
	const target = element.closest(".field") ?? element;
	target.classList.add(HIGHLIGHT_CLASS);
	highlighted = target;
	element.scrollIntoView({ block: "center" });
	return true;
}

export function clearConfigFieldHighlight(): void {
	if (highlighted === null) {
		return;
	}
	highlighted.classList.remove(HIGHLIGHT_CLASS);
	highlighted = null;
}

function openAncestorDetails(element: Element): void {
	let details = element.closest("details");
	while (details !== null) {
		details.open = true;
		details = details.parentElement?.closest("details") ?? null;
	}
}

function focusControl(element: HTMLElement, selection: RevealOptions["select"]): void {
	// A Markdown field keeps its textarea unfocusable while idle (the highlighted
	// mirror is the interactive copy); focusing the wrapper reveals it.
	const field = element.closest(".md-field");
	if (field instanceof HTMLElement && field.tabIndex >= 0) {
		field.focus();
		const textarea = element instanceof HTMLTextAreaElement ? element : field.querySelector("textarea");
		selectRange(textarea, selection);
		return;
	}
	element.focus();
	if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
		selectRange(element, selection);
	}
}

function selectRange(
	element: HTMLInputElement | HTMLTextAreaElement | null,
	selection: RevealOptions["select"],
): void {
	if (element === null || selection === null || selection === undefined) {
		return;
	}
	element.focus();
	element.setSelectionRange(selection.start, selection.start + selection.length);
}
