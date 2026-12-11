import {Naming} from "./naming.ts";

const defaultRosterFile = "roster.json";

export type ConvertedRoster = {
    courseName: string;
    students: RosterStudentEntry[];
}

export type RosterStudentEntry = {
    id: string;
    email: string;
    userName: string;
    fullName: string;
    section: string;
    repoURL?: string;
    githubUsername?: string;
}

export type StudentRepositoryRef = {
    owner: string;
    name: string;
}

const NOT_CURRENT_SCHEMA_MESSAGE = "Roster file is not in the current schema: expected a top-level \"courseName\" and a \"students\" array covering a single course and section. Run \"bun run roster-migrate\" to migrate an older roster file.";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateStudent(value: unknown, index: number): RosterStudentEntry {
    if (!isRecord(value)) {
        throw new Error(`Invalid roster: students[${index}] must be an object.`);
    }

    let requiredFields = ["id", "email", "userName", "fullName", "section"] as const;
    for (let field of requiredFields) {
        let fieldValue = value[field];
        if (typeof fieldValue !== "string" || !fieldValue.trim()) {
            throw new Error(`Invalid roster: students[${index}] is missing a non-empty "${field}".`);
        }
    }

    let student: RosterStudentEntry = {
        id: value["id"] as string,
        email: value["email"] as string,
        userName: value["userName"] as string,
        fullName: value["fullName"] as string,
        section: value["section"] as string,
    };

    let optionalFields = ["repoURL", "githubUsername"] as const;
    for (let field of optionalFields) {
        let fieldValue = value[field];
        if (fieldValue === undefined) {
            continue;
        }
        if (typeof fieldValue !== "string" || !fieldValue.trim()) {
            throw new Error(`Invalid roster: students[${index}] has an invalid "${field}"; expected a non-empty string or no value.`);
        }
        student[field] = fieldValue;
    }

    return student;
}

export function validateRoster(parsed: unknown): ConvertedRoster {
    if (!isRecord(parsed)) {
        throw new Error(NOT_CURRENT_SCHEMA_MESSAGE);
    }

    let courseName = parsed["courseName"];
    if (typeof courseName !== "string" || !courseName.trim()) {
        throw new Error(NOT_CURRENT_SCHEMA_MESSAGE);
    }

    let rawStudents = parsed["students"];
    if (!Array.isArray(rawStudents) || !rawStudents.length) {
        throw new Error("Invalid roster: \"students\" must be a non-empty array.");
    }

    let students = rawStudents.map((student, index) => validateStudent(student, index));

    let sections = [...new Set(students.map(student => student.section))];
    if (sections.length > 1) {
        throw new Error(`Invalid roster: file mixes sections (${sections.sort().join(", ")}). Each roster.json must contain a single section; split the file per section first.`);
    }

    return {
        courseName: courseName.trim(),
        students: students,
    };
}

export function parseRoster(fileContent: string): ConvertedRoster {
    let parsed: unknown;
    try {
        parsed = JSON.parse(fileContent);
    } catch (error) {
        throw new Error(`Roster file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    return validateRoster(parsed);
}

/**
 * Convert a roster parsed from an older file (no top-level courseName) to the
 * current schema. Already-current input is validated and returned unchanged,
 * so migration is idempotent. Validation still rejects mixed-section files.
 */
export function migrateRoster(parsed: unknown, courseName: string): ConvertedRoster {
    if (isRecord(parsed) && typeof parsed["courseName"] === "string" && parsed["courseName"].trim()) {
        return validateRoster(parsed);
    }

    if (!courseName.trim()) {
        throw new Error("Cannot migrate roster without a course name.");
    }

    if (!isRecord(parsed)) {
        throw new Error(NOT_CURRENT_SCHEMA_MESSAGE);
    }

    return validateRoster({
        courseName: courseName.trim(),
        students: parsed["students"],
    });
}

/**
 * Derive the course name from repository URLs using the naming convention
 * (course.section.id.name). Returns null when no URL carries one, and throws
 * when URLs disagree on the course.
 */
export function deriveCourseNameFromRepoURLs(repoURLs: (string | undefined)[]): string | null {
    let courseNames = new Set<string>();
    for (let repoURL of repoURLs) {
        if (!repoURL) {
            continue;
        }
        let repoName = repoURL.trim().replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/i, "");
        if (!repoName) {
            continue;
        }
        let courseName = Naming.parseRepositoryName(repoName).courseName;
        if (courseName) {
            courseNames.add(courseName);
        }
    }

    if (!courseNames.size) {
        return null;
    }
    if (courseNames.size > 1) {
        throw new Error(`Repository URLs disagree on the course name (${[...courseNames].sort().join(", ")}). Fix the roster URLs or migrate a single-section, single-course file.`);
    }

    return [...courseNames][0];
}

export function getSectionName(roster: ConvertedRoster): string {
    let section = roster.students[0]?.section;
    if (!section) {
        throw new Error("Invalid roster: cannot determine the section of an empty roster.");
    }
    return section;
}

export function repositoryNameForStudent(student: RosterStudentEntry, courseName: string): string {
    return repositoryRefForStudent(student, courseName, "").name;
}

export function repositoryRefForStudent(student: RosterStudentEntry, courseName: string, organization: string): StudentRepositoryRef {
    if (student.repoURL) {
        let match = student.repoURL.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
        if (match) {
            return {
                owner: match[1],
                name: match[2].replace(/\.git$/i, ""),
            };
        }

        let repoName = student.repoURL.trim().replace(/\/+$/, "").split("/").pop()?.replace(/\.git$/i, "");
        if (repoName) {
            return {owner: organization, name: repoName};
        }
    }

    // Fall back to the naming convention when the roster has no repo URL.
    let repoName = Naming.makeRepositoryName({
        courseName: courseName,
        sectionName: student.section,
        personName: student.userName,
        personID: student.id,
    });
    return {owner: organization, name: repoName};
}

export function askForRosterFilePath(): string {
    return prompt(`Enter the path to the roster file (default "${defaultRosterFile}"): `) ?? defaultRosterFile;
}

export async function askForInternalRosterFile(): Promise<ConvertedRoster> {
    let rosterFileName = askForRosterFilePath();
    let rosterFile = Bun.file(rosterFileName);
    if (!await rosterFile.exists()) {
        throw new Error(`Roster file "${rosterFileName}" does not exist`);
    }
    let rosterFileText = await rosterFile.text();
    return parseRoster(rosterFileText);
}

export function convertRosterToCSV(roster: ConvertedRoster): string {
    let header = "id,email,userName,fullName,section,repoURL,githubUsername";
    if (!roster.students.length) {
        return `${header}\n`;
    }

    let rows = roster.students.map(student =>
        [student.id, student.email, student.userName, student.fullName, student.section, student.repoURL ?? "", student.githubUsername ?? ""]
            .map(value => `"${value}"`)
            .join(",")
    );

    return [header, ...rows].join("\n");
}

export class RosterCreator {
    private readonly roster: ConvertedRoster;
    readonly filename: string;
    private readonly section: string;

    constructor(filename: string, courseName: string, section: string) {
        if (!courseName.trim()) {
            throw new Error("RosterCreator requires a non-empty course name.");
        }
        if (!section.trim()) {
            throw new Error("RosterCreator requires a non-empty section name.");
        }
        this.filename = filename;
        this.roster = {courseName: courseName.trim(), students: []};
        this.section = section.trim();
    }

    addStudent(student: Omit<RosterStudentEntry, "section">) {
        this.roster.students.push({...student, section: this.section});
    }

    async save() {
        let file = Bun.file(this.filename);
        await file.write(`${JSON.stringify(this.roster, null, 4)}\n`);
    }
}
