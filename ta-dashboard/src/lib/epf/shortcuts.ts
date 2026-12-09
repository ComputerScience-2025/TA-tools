/**
 * Keyboard shortcut helpers for the config editor.
 *
 * The event shape is structural so tests can pass plain objects without a DOM.
 */
export type ShortcutEvent = Pick<
	KeyboardEvent,
	"key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

/** Ctrl+S (or Cmd+S on macOS), without modifiers that would change its meaning. */
export function isSaveShortcut(event: ShortcutEvent): boolean {
	return (
		(event.ctrlKey || event.metaKey) &&
		!event.altKey &&
		!event.shiftKey &&
		event.key.toLowerCase() === "s"
	);
}

/** Ctrl+F (or Cmd+F on macOS): open the editor's find bar. */
export function isFindShortcut(event: ShortcutEvent): boolean {
	return (
		(event.ctrlKey || event.metaKey) &&
		!event.altKey &&
		!event.shiftKey &&
		event.key.toLowerCase() === "f"
	);
}

/**
 * Ctrl+H (Windows/Linux) or Cmd+Alt+F (macOS): open find with the replace row.
 *
 * Cmd+H is deliberately excluded: macOS reserves it for hiding the app.
 */
export function isReplaceShortcut(event: ShortcutEvent): boolean {
	if (!(event.ctrlKey || event.metaKey) || event.shiftKey) {
		return false;
	}
	const key = event.key.toLowerCase();
	if (event.ctrlKey && !event.metaKey && !event.altKey && key === "h") {
		return true;
	}
	return event.altKey && key === "f";
}
