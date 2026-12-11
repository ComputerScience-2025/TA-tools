import { describe, expect, test } from "bun:test";

import { downloadFileName, mimeTypeForFileName } from "./download.ts";

describe("downloadFileName", () => {
	test("keeps a plain filename", () => {
		expect(downloadFileName("report.md")).toBe("report.md");
	});

	test("takes the last segment of a POSIX or Windows path", () => {
		expect(downloadFileName("outputs/run/report.md")).toBe("report.md");
		expect(downloadFileName("outputs\\run\\report.md")).toBe("report.md");
	});

	test("falls back when there is no usable segment", () => {
		expect(downloadFileName("")).toBe("download");
		expect(downloadFileName("/")).toBe("download");
	});

	test("ignores a trailing slash", () => {
		expect(downloadFileName("outputs/run/")).toBe("run");
	});
});

describe("mimeTypeForFileName", () => {
	test("maps known extensions (case-insensitively)", () => {
		expect(mimeTypeForFileName("report.md")).toBe("text/markdown;charset=utf-8");
		expect(mimeTypeForFileName("REPORT.MD")).toBe("text/markdown;charset=utf-8");
		expect(mimeTypeForFileName("notes.markdown")).toBe("text/markdown;charset=utf-8");
		expect(mimeTypeForFileName("epf.toml")).toBe("application/toml;charset=utf-8");
		expect(mimeTypeForFileName("data.json")).toBe("application/json;charset=utf-8");
		expect(mimeTypeForFileName("page.html")).toBe("text/html;charset=utf-8");
		expect(mimeTypeForFileName("a.txt")).toBe("text/plain;charset=utf-8");
	});

	test("looks at the extension of the last path segment", () => {
		expect(mimeTypeForFileName("dir.md/report")).toBe("text/plain;charset=utf-8");
		expect(mimeTypeForFileName("dir/report.md")).toBe("text/markdown;charset=utf-8");
	});

	test("falls back to plain text for unknown or missing extensions", () => {
		expect(mimeTypeForFileName("README")).toBe("text/plain;charset=utf-8");
		expect(mimeTypeForFileName("archive.zip")).toBe("text/plain;charset=utf-8");
		expect(mimeTypeForFileName("trailingdot.")).toBe("text/plain;charset=utf-8");
		expect(mimeTypeForFileName("")).toBe("text/plain;charset=utf-8");
	});
});
