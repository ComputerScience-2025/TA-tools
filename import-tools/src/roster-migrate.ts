import {askForRosterFilePath, deriveCourseNameFromRepoURLs, getSectionName, migrateRoster, validateRoster} from "./helper/roster-internal.ts";
import type {ConvertedRoster} from "./helper/roster-internal.ts";

console.log("Migrating a roster file to the current schema (top-level courseName)...");

let rosterFileName = askForRosterFilePath();
let rosterFile = Bun.file(rosterFileName);
if (!await rosterFile.exists()) {
    throw new Error(`Roster file "${rosterFileName}" does not exist`);
}

let parsed: unknown;
try {
    parsed = JSON.parse(await rosterFile.text());
} catch (error) {
    throw new Error(`Roster file "${rosterFileName}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
}

if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && "courseName" in parsed) {
    let roster = validateRoster(parsed);
    console.log(`Roster "${rosterFileName}" is already in the current schema (course "${roster.courseName}", section "${getSectionName(roster)}", ${roster.students.length} student(s)). Nothing to do.`);
    process.exit(0);
}

let rawStudents: unknown = undefined;
if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    rawStudents = (parsed as Record<string, unknown>)["students"];
}
let repoURLs: (string | undefined)[] = [];
if (Array.isArray(rawStudents)) {
    for (let student of rawStudents) {
        if (typeof student === "object" && student !== null && !Array.isArray(student) && typeof student["repoURL"] === "string") {
            repoURLs.push(student["repoURL"] as string);
        } else {
            repoURLs.push(undefined);
        }
    }
}

let courseName = deriveCourseNameFromRepoURLs(repoURLs);
if (!courseName) {
    courseName = (prompt("Enter the course name: ") ?? "").trim();
    if (!courseName) {
        console.error("No course name provided. Exiting...");
        process.exit(1);
    }
} else {
    console.log(`Derived course name "${courseName}" from repository URLs.`);
}

let roster: ConvertedRoster = migrateRoster(parsed, courseName);
await rosterFile.write(`${JSON.stringify(roster, null, 4)}\n`);
console.log(`Migrated roster "${rosterFileName}" to the current schema (course "${roster.courseName}", section "${getSectionName(roster)}", ${roster.students.length} student(s)).`);
