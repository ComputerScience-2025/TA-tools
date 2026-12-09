/**
 * Find and replace over the values of an editable config document.
 *
 * The browser editor keeps the parsed TOML object as its source of truth and
 * renders the schema tree as form controls, so there is no single text buffer
 * to search. These helpers walk the same descriptor tree the form renders,
 * enumerate the string values that are actually editable, and map matches back
 * to config paths. The editor uses the paths to reveal the control and to write
 * replacements; nothing here touches the DOM.
 */

import { getAtPath, isRecord, setAtPath } from "./config-object.ts";
import type { ConfigPath, RawConfigObject } from "./config-object.ts";
import type { ConfigFieldDescriptor } from "./config-form-schema.ts";

export type SearchableConfigString = {
    path: ConfigPath;
    value: string;
};

export type ConfigSearchOptions = {
    query: string;
    matchCase?: boolean;
    wholeWord?: boolean;
};

export type ConfigValueMatch = {
    path: ConfigPath;
    /** Offset of the match inside the value. */
    start: number;
    /** Length of the matched text. */
    length: number;
    /** Matched text exactly as it appears in the value. */
    text: string;
    /** The complete value the match belongs to. */
    value: string;
};

export type ConfigReplaceResult = {
    /** Number of occurrences actually replaced. */
    occurrences: number;
    /** Number of values changed. */
    fields: number;
};

/**
 * String values the form renders, in document order.
 *
 * Hidden fields, values of unsupported shapes, enums, numbers and booleans are
 * left out. Unknown properties preserved from a newer config are not rendered,
 * so they are not searchable either.
 */
export function collectSearchableConfigStrings(
    raw: RawConfigObject,
    descriptor: ConfigFieldDescriptor,
): SearchableConfigString[] {
    const values: SearchableConfigString[] = [];
    collectInto(raw, descriptor, [], values);
    return values;
}

function collectInto(
    value: unknown,
    descriptor: ConfigFieldDescriptor,
    path: ConfigPath,
    output: SearchableConfigString[],
): void {
    if (descriptor.hidden === true) {
        return;
    }
    switch (descriptor.kind) {
        case "object": {
            if (!isRecord(value)) {
                return;
            }
            for (const property of descriptor.properties ?? []) {
                if (property.hidden === true || typeof property.key !== "string") {
                    continue;
                }
                if (!Object.prototype.hasOwnProperty.call(value, property.key)) {
                    continue;
                }
                collectInto(value[property.key], property, [...path, property.key], output);
            }
            return;
        }
        case "record": {
            const additional = descriptor.additional;
            if (!isRecord(value) || additional === undefined) {
                return;
            }
            for (const [key, entry] of Object.entries(value)) {
                collectInto(entry, additional, [...path, key], output);
            }
            return;
        }
        case "array": {
            const items = descriptor.items;
            if (!Array.isArray(value) || items === undefined) {
                return;
            }
            value.forEach((entry, index) => {
                collectInto(entry, items, [...path, index], output);
            });
            return;
        }
        case "string": {
            if (typeof value === "string") {
                output.push({ path: [...path], value });
            }
            return;
        }
        default:
            return;
    }
}

const WORD_CHARACTER = /[A-Za-z0-9_]/;

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWholeWord(value: string, start: number, length: number): boolean {
    const before = start > 0 ? value[start - 1] ?? "" : "";
    const after = start + length < value.length ? value[start + length] ?? "" : "";
    return !WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after);
}

/** Every match of the query in the rendered string values, in document order. */
export function findConfigValueMatches(
    raw: RawConfigObject,
    descriptor: ConfigFieldDescriptor,
    options: ConfigSearchOptions,
): ConfigValueMatch[] {
    const query = options.query;
    if (query.length === 0) {
        return [];
    }
    const pattern = new RegExp(escapeRegExp(query), options.matchCase === true ? "g" : "gi");
    const matches: ConfigValueMatch[] = [];
    for (const entry of collectSearchableConfigStrings(raw, descriptor)) {
        pattern.lastIndex = 0;
        for (const match of entry.value.matchAll(pattern)) {
            const text = match[0];
            const start = match.index ?? 0;
            if (options.wholeWord === true && !isWholeWord(entry.value, start, text.length)) {
                continue;
            }
            matches.push({
                path: entry.path,
                start,
                length: text.length,
                text,
                value: entry.value,
            });
        }
    }
    return matches;
}

/**
 * Apply matches produced by {@link findConfigValueMatches}.
 *
 * A match is only applied when the value still contains exactly that text at
 * that offset, so a stale search result cannot overwrite an edit made after
 * the search. Replacements never shift the offsets of the other matches in the
 * same value because each value is rewritten from the end backwards.
 */
export function replaceConfigValueMatches(
    raw: RawConfigObject,
    matches: readonly ConfigValueMatch[],
    replacement: string,
): ConfigReplaceResult {
    const groups = new Map<string, { path: ConfigPath; matches: ConfigValueMatch[] }>();
    for (const match of matches) {
        const key = JSON.stringify(match.path);
        const group = groups.get(key);
        if (group === undefined) {
            groups.set(key, { path: match.path, matches: [match] });
        } else {
            group.matches.push(match);
        }
    }

    let occurrences = 0;
    let fields = 0;
    for (const group of groups.values()) {
        const current = getAtPath(raw, group.path);
        if (typeof current !== "string") {
            continue;
        }
        const ordered = [...group.matches].sort((left, right) => right.start - left.start);
        let next = current;
        let changed = 0;
        for (const match of ordered) {
            if (match.start < 0 || match.start + match.length > next.length) {
                continue;
            }
            if (next.slice(match.start, match.start + match.length) !== match.text) {
                continue;
            }
            next = next.slice(0, match.start) + replacement + next.slice(match.start + match.length);
            changed += 1;
        }
        if (changed === 0) {
            continue;
        }
        setAtPath(raw, group.path, next);
        occurrences += changed;
        fields += 1;
    }
    return { occurrences, fields };
}
