import { describe, expect, test } from "bun:test";

import {
    collectSearchableConfigStrings,
    findConfigValueMatches,
    replaceConfigValueMatches,
} from "./config-search.ts";
import { buildConfigFormDescriptor } from "./config-form-schema.ts";
import { createDefaultDocument, getAtPath, setAtPath } from "./config-object.ts";
import type { ConfigFieldDescriptor } from "./config-form-schema.ts";
import type { RawConfigObject } from "./config-object.ts";

function root(): ConfigFieldDescriptor {
    const result = buildConfigFormDescriptor();
    expect(result.ok).toBe(true);
    if (!result.ok) {
        throw new Error(result.message);
    }
    return result.descriptor;
}

function document(): RawConfigObject {
    const raw = createDefaultDocument();
    setAtPath(raw, ["output_viewing", "webui_base_url"], "https://needle.example");
    setAtPath(raw, ["llm", "providers", "openai", "endpoint"], "https://needle.example/v1");
    setAtPath(raw, ["analysis_workflows", 0, "prompt"], "first needle\nsecond NEEDLE");
    setAtPath(raw, ["analysis_workflows", 0, "input_files_searches", 0, "excluded_files"], [
        "needle.cpp",
        "other.h",
    ]);
    return raw;
}

describe("collectSearchableConfigStrings", () => {
    test("walks rendered string values in document order", () => {
        const raw = document();
        const values = collectSearchableConfigStrings(raw, root());
        const paths = values.map((entry) => entry.path.join("."));
        expect(paths).toContain("output_viewing.webui_base_url");
        expect(paths).toContain("llm.providers.openai.endpoint");
        expect(paths).toContain("analysis_workflows.0.prompt");
        expect(paths).toContain("analysis_workflows.0.input_files_searches.0.excluded_files.0");
        expect(paths.indexOf("output_viewing.webui_base_url")).toBeLessThan(
            paths.indexOf("llm.providers.openai.endpoint"),
        );
        expect(paths.indexOf("llm.providers.openai.endpoint")).toBeLessThan(
            paths.indexOf("analysis_workflows.0.prompt"),
        );
    });

    test("skips hidden, numeric and unknown values", () => {
        const raw = document();
        setAtPath(raw, ["future_flag"], "needle");
        setAtPath(raw, ["llm", "models", "general_analysis", "seed"], 42);
        const paths = collectSearchableConfigStrings(raw, root()).map((entry) => entry.path.join("."));
        expect(paths).not.toContain("version");
        expect(paths).not.toContain("future_flag");
        expect(paths).not.toContain("llm.models.general_analysis.seed");
    });
});

describe("findConfigValueMatches", () => {
    test("matches every occurrence, case-insensitively by default", () => {
        const matches = findConfigValueMatches(document(), root(), { query: "needle" });
        expect(matches.map((match) => match.path.join("."))).toEqual([
            "output_viewing.webui_base_url",
            "llm.providers.openai.endpoint",
            "analysis_workflows.0.input_files_searches.0.excluded_files.0",
            "analysis_workflows.0.prompt",
            "analysis_workflows.0.prompt",
        ]);
        expect(matches[3]?.text).toBe("needle");
        expect(matches[4]?.text).toBe("NEEDLE");
    });

    test("honours match case", () => {
        const matches = findConfigValueMatches(document(), root(), { query: "needle", matchCase: true });
        expect(matches).toHaveLength(4);
        expect(matches.some((match) => match.text === "NEEDLE")).toBe(false);
    });

    test("honours whole word", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "needle needle_needle needle.cpp needle");
        const matches = findConfigValueMatches(raw, root(), { query: "needle", wholeWord: true });
        expect(matches).toHaveLength(3);
        expect(matches.map((match) => match.start)).toEqual([0, 21, 32]);
    });

    test("returns nothing for an empty query", () => {
        expect(findConfigValueMatches(document(), root(), { query: "" })).toEqual([]);
    });

    test("treats regex characters literally", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "a.b axb");
        const matches = findConfigValueMatches(raw, root(), { query: "a.b" });
        expect(matches).toHaveLength(1);
        expect(matches[0]?.start).toBe(0);
    });
});

describe("replaceConfigValueMatches", () => {
    test("replaces one occurrence at its offset", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "foo foo");
        const matches = findConfigValueMatches(raw, root(), { query: "foo" });
        const result = replaceConfigValueMatches(raw, [matches[1]!], "bar");
        expect(result).toEqual({ occurrences: 1, fields: 1 });
        expect(getAtPath(raw, ["analysis_workflows", 0, "prompt"])).toBe("foo bar");
    });

    test("replaces every occurrence and counts fields", () => {
        const raw = document();
        const matches = findConfigValueMatches(raw, root(), { query: "needle" });
        const result = replaceConfigValueMatches(raw, matches, "pin");
        expect(result).toEqual({ occurrences: 5, fields: 4 });
        expect(getAtPath(raw, ["output_viewing", "webui_base_url"])).toBe("https://pin.example");
        expect(getAtPath(raw, ["analysis_workflows", 0, "prompt"])).toBe("first pin\nsecond pin");
        expect(getAtPath(raw, ["analysis_workflows", 0, "input_files_searches", 0, "excluded_files"])).toEqual([
            "pin.cpp",
            "other.h",
        ]);
    });

    test("does not loop when the replacement contains the query", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "qqq qqq");
        const matches = findConfigValueMatches(raw, root(), { query: "qqq" });
        const result = replaceConfigValueMatches(raw, matches, "qqqq");
        expect(result).toEqual({ occurrences: 2, fields: 1 });
        expect(getAtPath(raw, ["analysis_workflows", 0, "prompt"])).toBe("qqqq qqqq");
    });

    test("skips a stale match", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "foo");
        const matches = findConfigValueMatches(raw, root(), { query: "foo" });
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "different");
        const result = replaceConfigValueMatches(raw, matches, "bar");
        expect(result).toEqual({ occurrences: 0, fields: 0 });
        expect(getAtPath(raw, ["analysis_workflows", 0, "prompt"])).toBe("different");
    });

    test("ignores a value that stopped being a string", () => {
        const raw = createDefaultDocument();
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], "foo");
        const matches = findConfigValueMatches(raw, root(), { query: "foo" });
        setAtPath(raw, ["analysis_workflows", 0, "prompt"], 7);
        expect(replaceConfigValueMatches(raw, matches, "bar")).toEqual({ occurrences: 0, fields: 0 });
    });
});
