import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, test } from "bun:test";

import {
    RosterCreator,
    convertRosterToCSV,
    deriveCourseNameFromRepoURLs,
    getSectionName,
    migrateRoster,
    parseRoster,
    repositoryNameForStudent,
    validateRoster,
} from "./roster-internal.ts";
import type {ConvertedRoster, RosterStudentEntry} from "./roster-internal.ts";

function student(overrides: Partial<RosterStudentEntry> = {}): RosterStudentEntry {
    return {
        id: "123",
        email: "jdoe@seattleu.edu",
        userName: "jdoe",
        fullName: "Jane Doe",
        section: "26Fall-01",
        repoURL: "https://github.com/SomeOrg/CPSC3200.26Fall-01.123.jdoe",
        ...overrides,
    };
}

function rosterJSON(students: RosterStudentEntry[]): string {
    return JSON.stringify({courseName: "CPSC3200", students: students});
}

describe("parseRoster", () => {
    test("parses a current-schema roster", () => {
        let roster = parseRoster(rosterJSON([student()]));

        expect(roster.courseName).toBe("CPSC3200");
        expect(roster.students).toHaveLength(1);
        expect(roster.students[0].section).toBe("26Fall-01");
        expect(getSectionName(roster)).toBe("26Fall-01");
    });

    test("rejects a roster without a top-level courseName and points at roster-migrate", () => {
        let oldSchema = JSON.stringify({students: [student()]});

        expect(() => parseRoster(oldSchema)).toThrow("roster-migrate");
    });

    test("rejects an empty courseName", () => {
        let roster = JSON.stringify({courseName: "  ", students: [student()]});

        expect(() => parseRoster(roster)).toThrow("roster-migrate");
    });

    test("rejects an empty students array", () => {
        expect(() => parseRoster(rosterJSON([]))).toThrow("non-empty array");
    });

    test("rejects a student missing a required field", () => {
        let incomplete = [{id: "123", email: "jdoe@seattleu.edu", userName: "jdoe", fullName: "Jane Doe"}];

        expect(() => parseRoster(rosterJSON(incomplete as RosterStudentEntry[]))).toThrow("\"section\"");
    });

    test("rejects a roster mixing sections and lists them", () => {
        let mixed = rosterJSON([student(), student({id: "456", section: "26Fall-02"})]);

        expect(() => parseRoster(mixed)).toThrow("26Fall-01, 26Fall-02");
    });

    test("rejects invalid JSON", () => {
        expect(() => parseRoster("{not json")).toThrow("not valid JSON");
    });
});

describe("migrateRoster", () => {
    test("adds courseName to an older roster file", () => {
        let migrated = migrateRoster({students: [student()]}, "CPSC3200");

        expect(migrated.courseName).toBe("CPSC3200");
        expect(migrated.students).toHaveLength(1);
        expect(migrated.students[0].repoURL).toBe("https://github.com/SomeOrg/CPSC3200.26Fall-01.123.jdoe");
    });

    test("is idempotent on an already-current roster", () => {
        let migrated = migrateRoster({courseName: "CPSC3200", students: [student()]}, "IGNORED");

        expect(migrated.courseName).toBe("CPSC3200");
    });

    test("rejects mixed-section files instead of silently keeping them", () => {
        let mixed = {students: [student(), student({section: "26Fall-02"})]};

        expect(() => migrateRoster(mixed, "CPSC3200")).toThrow("mixes sections");
    });

    test("validates its input through the same rules as parseRoster", () => {
        expect(validateRoster({courseName: "CPSC3200", students: [student()]})).toEqual({
            courseName: "CPSC3200",
            students: [student()],
        });
    });
});

describe("deriveCourseNameFromRepoURLs", () => {
    test("derives the course from a repoURL", () => {
        expect(deriveCourseNameFromRepoURLs([student().repoURL])).toBe("CPSC3200");
    });

    test("returns null when no URL carries a course", () => {
        expect(deriveCourseNameFromRepoURLs([undefined, undefined])).toBeNull();
    });

    test("throws when URLs disagree on the course", () => {
        let other = "https://github.com/SomeOrg/CPSC5000.26Fall-01.456.asmith";

        expect(() => deriveCourseNameFromRepoURLs([student().repoURL, other])).toThrow("disagree on the course");
    });
});

describe("repositoryNameForStudent", () => {
    test("prefers the name from repoURL", () => {
        expect(repositoryNameForStudent(student(), "IGNORED")).toBe("CPSC3200.26Fall-01.123.jdoe");
    });

    test("falls back to the naming convention without a repoURL", () => {
        let withoutRepo = student({repoURL: undefined});

        expect(repositoryNameForStudent(withoutRepo, "CPSC3200")).toBe("CPSC3200.26Fall-01.123.jdoe");
    });
});

describe("convertRosterToCSV", () => {
    test("uses an explicit header including optional columns", () => {
        let roster: ConvertedRoster = {courseName: "CPSC3200", students: [student()]};

        expect(convertRosterToCSV(roster)).toBe(
            "id,email,userName,fullName,section,repoURL,githubUsername\n"
            + "\"123\",\"jdoe@seattleu.edu\",\"jdoe\",\"Jane Doe\",\"26Fall-01\",\"https://github.com/SomeOrg/CPSC3200.26Fall-01.123.jdoe\",\"\""
        );
    });

    test("returns only the header for an empty roster", () => {
        let roster: ConvertedRoster = {courseName: "CPSC3200", students: []};

        expect(convertRosterToCSV(roster)).toBe("id,email,userName,fullName,section,repoURL,githubUsername\n");
    });
});

describe("RosterCreator", () => {
    test("writes the top-level courseName and stamps section per student", async () => {
        let directory = await fs.mkdtemp(path.join(os.tmpdir(), "import-tools-roster-"));
        try {
            let filename = path.join(directory, "roster.json");
            let creator = new RosterCreator(filename, "CPSC3200", "26Fall-01");
            creator.addStudent({
                id: "123",
                email: "jdoe@seattleu.edu",
                userName: "jdoe",
                fullName: "Jane Doe",
            });
            await creator.save();

            let saved = parseRoster(await Bun.file(filename).text());
            expect(saved.courseName).toBe("CPSC3200");
            expect(saved.students).toEqual([student({repoURL: undefined})]);
        } finally {
            await fs.rm(directory, {recursive: true, force: true});
        }
    });
});
