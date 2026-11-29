import { describe, expect, test } from "bun:test";

import { isSaveShortcut } from "./shortcuts.ts";
import type { ShortcutEvent } from "./shortcuts.ts";

function shortcut(overrides: Partial<ShortcutEvent> = {}): ShortcutEvent {
	return {
		key: "s",
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		shiftKey: false,
		...overrides
	};
}

describe("isSaveShortcut", () => {
	test("matches Ctrl+S", () => {
		expect(isSaveShortcut(shortcut({ ctrlKey: true }))).toBe(true);
	});

	test("matches Cmd+S", () => {
		expect(isSaveShortcut(shortcut({ metaKey: true }))).toBe(true);
	});

	test("matches an uppercase S", () => {
		expect(isSaveShortcut(shortcut({ key: "S", ctrlKey: true }))).toBe(true);
	});

	test("ignores a bare S", () => {
		expect(isSaveShortcut(shortcut())).toBe(false);
	});

	test("ignores Ctrl+Shift+S", () => {
		expect(isSaveShortcut(shortcut({ ctrlKey: true, shiftKey: true }))).toBe(false);
	});

	test("ignores Ctrl+Alt+S", () => {
		expect(isSaveShortcut(shortcut({ ctrlKey: true, altKey: true }))).toBe(false);
	});

	test("ignores other keys", () => {
		expect(isSaveShortcut(shortcut({ key: "f", ctrlKey: true }))).toBe(false);
	});
});
