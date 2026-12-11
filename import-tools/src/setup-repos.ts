import {askForInternalRosterFile, getSectionName, repositoryNameForStudent, RosterCreator} from "./helper/roster-internal.ts";
import {octokit, OctokitRequestError} from "./helper/service.ts";
import {Config} from "./helper/config.ts";
import {sleep} from "./helper/sleep.ts";

console.log("Setting up repositories for students");

let roster = await askForInternalRosterFile();
console.log(roster);

let organization = Config.GitHub.organizationName();
console.log(`Org: "${organization}" Course name: "${roster.courseName}", section name: "${getSectionName(roster)}"`);
let confirmation = prompt("Is this correct? (yes/no): ");
if (confirmation !== "yes") {
    console.log("Exiting...");
    process.exit(1);
}

// Create a RosterCreator instance to save updates
let rosterCreator = new RosterCreator("roster_updated.json", roster.courseName, getSectionName(roster));

for (let student of roster.students) {
    console.log(`Student: ${student.fullName} (${student.userName})`);
    let repoName = repositoryNameForStudent(student, roster.courseName);
    let repoExists = true;

    try {
        let resp = await octokit.request("GET /repos/{owner}/{repo}", {
            owner: organization,
            repo: repoName,
        });
        repoExists = resp.status == 200;
    } catch (e) {
        if (e instanceof OctokitRequestError) {
            if (e.status == 404) {
                repoExists = false;
            }
        } else {
            console.error("Unknown error when checking for repository");
            console.log(e);
        }
    }

    if (repoExists) {
        console.log(`Repository "${repoName}" already exists`);
        rosterCreator.addStudent(student);
        continue;
    }

    console.log(`Repository "${repoName}" does not exist, creating...`);
    try {
        let createRepoResp = await octokit.request("POST /orgs/{org}/repos", {
            org: organization,
            name: repoName,
            private: true,
        });
        if (createRepoResp.status == 201) {
            console.log(`Repository "${repoName}" created`);
            await sleep(1000); // Sleep for 1 second to ensure the repository is fully ready before adding files and collaborators

            // Initialize the repository with a README.md file
            console.log("Initializing repository...");
            let repoInitializationResp = await octokit.request("PUT /repos/{owner}/{repo}/contents/{path}", {
                owner: organization,
                repo: repoName,
                path: "README.md",
                message: "Initial commit",
                content: Buffer.from(`# ${repoName}\n\nRepository for ${student.fullName}'s submissions`).toString('base64'),
            });

            if (repoInitializationResp.status == 201) {
                console.log(`Initialized repository "${repoName}" with README.md`);
            } else {
                console.error(`Error initializing repository, status: ${repoInitializationResp.status}`);
                console.log(repoInitializationResp);
            }

            // Save the repository URL to the student's data
            student.repoURL = `https://github.com/${organization}/${repoName}`;
        } else {
            console.error(`Error creating repository, status: ${createRepoResp.status}`);
            console.log(createRepoResp);
        }
    } catch (e) {
        console.error("Error creating repository");
        console.log(e);
    }
    
    console.log("Adding student to the repository");
    console.assert(student.email.includes("@"), "Student email should be a valid email");
    let inviteeUsername = student.email;
    try {
        await octokit.rest.repos.addCollaborator({
            owner:  organization,
            repo: repoName,
            username: inviteeUsername,
            permission: "pull", // Read access
        });
        console.log(`Added ${inviteeUsername} to ${repoName}`);
    } catch (error) {
        console.error(`Failed to add ${inviteeUsername} to ${repoName}:`, error);
        if (error instanceof OctokitRequestError && error.status === 404) {
            console.error(`User ${inviteeUsername} not found on GitHub.`);
        }
    }

    // Add the updated student to the roster
    rosterCreator.addStudent(student);
}

// Save the updated roster
await rosterCreator.save();
console.log("Updated roster saved to 'roster_updated.json'");
