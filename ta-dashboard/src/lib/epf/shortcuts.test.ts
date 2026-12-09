import { describe, expect, test } from "bun:test";

import { isFindShortcut, isReplaceShortcut, isSaveShortcut } from "./shortcuts.ts";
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

describe("isFindShortcut", () => {
	test("matches Ctrl+F", () => {
		expect(isFindShortcut(shortcut({ key: "f", ctrlKey: true }))).toBe(true);
	});

	test("matches Cmd+F", () => {
		expect(isFindShortcut(shortcut({ key: "F", metaKey: true }))).toBe(true);
	});

	test("ignores Ctrl+Alt+F", () => {
		expect(isFindShortcut(shortcut({ key: "f", ctrlKey: true, altKey: true }))).toBe(false);
	});

	test("ignores Ctrl+Shift+F", () => {
		expect(isFindShortcut(shortcut({ key: "f", ctrlKey: true, shiftKey: true }))).toBe(false);
	});

	test("ignores a bare F", () => {
		expect(isFindShortcut(shortcut({ key: "f" }))).toBe(false);
	});
});

describe("isReplaceShortcut", () => {
	test("matches Ctrl+H", () => {
		expect(isReplaceShortcut(shortcut({ key: "h", ctrlKey: true }))).toBe(true);
	});

	test("matches Cmd+Alt+F", () => {
		expect(isReplaceShortcut(shortcut({ key: "f", metaKey: true, altKey: true }))).toBe(true);
	});

	test("matches Ctrl+Alt+F", () => {
		expect(isReplaceShortcut(shortcut({ key: "f", ctrlKey: true, altKey: true }))).toBe(true);
	});

	test("ignores Cmd+H", () => {
		expect(isReplaceShortcut(shortcut({ key: "h", metaKey: true }))).toBe(false);
	});

	test("ignores Ctrl+Shift+H", () => {
		expect(isReplaceShortcut(shortcut({ key: "h", ctrlKey: true, shiftKey: true }))).toBe(false);
	});

	test("ignores a bare F", () => {
		expect(isReplaceShortcut(shortcut({ key: "f" }))).toBe(false);
	});
});
