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
