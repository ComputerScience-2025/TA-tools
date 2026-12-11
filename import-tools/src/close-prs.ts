import {octokit} from "./helper/service.ts";
import {Config} from "./helper/config.ts";
import {askForInternalRosterFile, getSectionName, repositoryNameForStudent} from "./helper/roster-internal.ts";


console.log("Closing Pull Requests in batch...");

let roster = await askForInternalRosterFile();
let titleFilter = prompt("Enter the string to search for in PR titles: ") ?? "";

console.log(`Course: ${roster.courseName}, Section: ${getSectionName(roster)}`);
console.log(`Will close PRs containing: "${titleFilter}"`);

const confirmClose = prompt("Are you sure you want to close these PRs? (yes/no): ");
if (confirmClose?.toLowerCase() !== "yes") {
    console.log("Operation cancelled.");
    process.exit(0);
}

console.log("Getting repositories from roster...");
let targetRepos = [...new Set(roster.students.map(student => repositoryNameForStudent(student, roster.courseName)))];
console.log(`Found ${targetRepos.length} repositories in roster (course: ${roster.courseName}, section: ${getSectionName(roster)})`);

let closedCount = 0;
let totalPRsFound = 0;

for (let repoName of targetRepos) {
    console.log(`\nProcessing repository: ${repoName}`);

    try {
        // Get all open pull requests for this repository
        const { data: pullRequests } = await octokit.rest.pulls.list({
            owner: Config.GitHub.organizationName(),
            repo: repoName,
            state: "open",
            per_page: 100,
        });
        
        console.log(`  Found ${pullRequests.length} open PR(s)`);
        
        // Filter PRs by title
        const matchingPRs = pullRequests.filter(pr =>
            pr.title.includes(titleFilter)
        );
        
        if (matchingPRs.length === 0) {
            console.log(`  No PRs matching "${titleFilter}"`);
            continue;
        }
        
        totalPRsFound += matchingPRs.length;
        console.log(`  Found ${matchingPRs.length} matching PR(s)`);
        
        // Close each matching PR
        for (let pr of matchingPRs) {
            console.log(`  Closing PR #${pr.number}: "${pr.title}"`);
            
            await octokit.rest.pulls.update({
                owner: Config.GitHub.organizationName(),
                repo: repoName,
                pull_number: pr.number,
                state: "closed",
            });
            
            console.log(`  ✓ Closed PR #${pr.number}`);
            closedCount++;
        }
    } catch (error) {
        console.error(`  Error processing repository ${repoName}:`, error);
    }
}

console.log(`\n=== Summary ===`);
console.log(`Repositories processed: ${targetRepos.length}`);
console.log(`Total PRs found matching "${titleFilter}": ${totalPRsFound}`);
console.log(`PRs closed: ${closedCount}`);

