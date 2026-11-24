import {Config} from "./helper/config.ts";
import {Naming} from "./helper/naming.ts";
import {askForInternalRosterFile} from "./helper/roster-internal.ts";
import type {RosterStudentEntry} from "./helper/roster-internal.ts";
import {
    buildReviewPingComment,
    hasReviewPingMarker,
    isPublishedReview,
    selectPingTargets,
    selectPullRequest,
    summarizeReviews,
} from "./helper/review-ping.ts";
import type {CollaboratorSummary, PullRequestSummary, ReviewSummary} from "./helper/review-ping.ts";
import {octokit} from "./helper/service.ts";
import {sleep} from "./helper/sleep.ts";


type RepositoryRef = {
    owner: string;
    name: string;
};

type ScanResult = {
    student: RosterStudentEntry;
    repository: RepositoryRef;
    status: "ready" | "skipped";
    reason: string;
    pullRequest: PullRequestSummary | null;
    reviewSummary: string;
    targets: string[];
    commentBody: string;
};

type PostFailure = {
    repository: string;
    pullNumber: number;
    message: string;
};


console.log("Notifying read-only collaborators that a review is available...");

let roster = await askForInternalRosterFile();
let organization = Config.GitHub.organizationName();
let courseName = prompt("Enter the course name: ") ?? "YOU_FORGOT_TO_ENTER_A_COURSE_NAME";
let sectionName = prompt("Enter the section name: ") ?? "YOU_FORGOT_TO_ENTER_A_SECTION_NAME";
let assignmentName = (prompt("Enter the assignment name (PR branch/title): ") ?? "").trim();
if (!assignmentName) {
    console.error("No assignment name provided. Exiting...");
    process.exit(1);
}
let customBody = (prompt("Custom comment template (blank for default; supports {{mentions}}, {{pr}}, {{title}}, {{url}}): ") ?? "").trim();
let includeTeams = (prompt("Include team-based read-only access? (yes/no): ") ?? "no").toLowerCase() === "yes";

let selfLogin = (process.env.GITHUB_USERNAME ?? "").trim();
if (!selfLogin) {
    try {
        selfLogin = (await octokit.rest.users.getAuthenticated()).data.login;
    } catch (error) {
        console.warn(`Could not determine the authenticated user (${describeError(error)}); self-mentions are not filtered.`);
    }
}

function describeError(error: unknown): string {
    if (error instanceof Error) {
        if ("status" in error && typeof error.status === "number") {
            return `HTTP ${error.status}: ${error.message}`;
        }
        return error.message;
    }
    return String(error);
}

function resolveRepository(student: RosterStudentEntry, org: string, course: string, section: string): RepositoryRef {
    if (student.repoURL) {
        let match = student.repoURL.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
        if (match) {
            return {
                owner: match[1],
                name: match[2].replace(/\.git$/i, ""),
            };
        }
    }

    // Fall back to the naming convention when the roster has no repo URL.
    let repoName = Naming.makeRepositoryName({
        courseName: course,
        sectionName: section,
        personName: student.userName,
        personID: student.id,
    });
    return {owner: org, name: repoName};
}

async function listPullRequests(repository: RepositoryRef): Promise<PullRequestSummary[]> {
    let pullRequests = await octokit.paginate(octokit.rest.pulls.list, {
        owner: repository.owner,
        repo: repository.name,
        state: "all",
        per_page: 100,
    });

    return pullRequests.map(pullRequest => ({
        number: pullRequest.number,
        title: pullRequest.title,
        headRef: pullRequest.head.ref,
        authorLogin: pullRequest.user?.login ?? null,
        updatedAt: pullRequest.updated_at,
    }));
}

async function listReviews(repository: RepositoryRef, pullNumber: number): Promise<ReviewSummary[]> {
    let reviews = await octokit.paginate(octokit.rest.pulls.listReviews, {
        owner: repository.owner,
        repo: repository.name,
        pull_number: pullNumber,
        per_page: 100,
    });

    return reviews.map(review => ({
        state: review.state,
        submittedAt: review.submitted_at ?? null,
        reviewerLogin: review.user?.login ?? null,
    }));
}

async function listCommentBodies(repository: RepositoryRef, pullNumber: number): Promise<(string | null)[]> {
    let comments = await octokit.paginate(octokit.rest.issues.listComments, {
        owner: repository.owner,
        repo: repository.name,
        issue_number: pullNumber,
        per_page: 100,
    });

    return comments.map(comment => comment.body ?? null);
}

async function listReadOnlyCollaborators(repository: RepositoryRef, withTeams: boolean): Promise<CollaboratorSummary[]> {
    let collaborators = await octokit.paginate(octokit.rest.repos.listCollaborators, {
        owner: repository.owner,
        repo: repository.name,
        affiliation: "all",
        per_page: 100,
    });

    let summaries: CollaboratorSummary[] = collaborators.map(collaborator => ({
        login: collaborator.login,
        roleName: collaborator.role_name ?? null,
        canPush: collaborator.permissions?.push === true,
    }));

    if (withTeams) {
        summaries.push(...await listTeamReadOnlyMembers(repository));
    }

    return summaries;
}

async function listTeamReadOnlyMembers(repository: RepositoryRef): Promise<CollaboratorSummary[]> {
    let members: CollaboratorSummary[] = [];

    try {
        let teams = await octokit.paginate(octokit.rest.repos.listTeams, {
            owner: repository.owner,
            repo: repository.name,
            per_page: 100,
        });

        for (let team of teams) {
            let permission: string = team.permission;
            if (permission !== "pull" && permission !== "read") {
                continue;
            }

            try {
                let teamMembers = await octokit.paginate(octokit.rest.teams.listMembersInOrg, {
                    org: repository.owner,
                    team_slug: team.slug,
                    role: "member",
                    per_page: 100,
                });
                for (let member of teamMembers) {
                    members.push({login: member.login, roleName: permission, canPush: false});
                }
            } catch (error) {
                console.warn(`Could not list members of team ${team.slug}: ${describeError(error)}`);
            }
        }
    } catch (error) {
        console.warn(`Could not list teams for ${repository.owner}/${repository.name}: ${describeError(error)}`);
    }

    return members;
}

function skippedResult(student: RosterStudentEntry, repository: RepositoryRef, reason: string): ScanResult {
    return {
        student,
        repository,
        status: "skipped",
        reason,
        pullRequest: null,
        reviewSummary: "",
        targets: [],
        commentBody: "",
    };
}

async function scanStudent(student: RosterStudentEntry): Promise<ScanResult> {
    let repository = resolveRepository(student, organization, courseName, sectionName);

    try {
        let pullRequests = await listPullRequests(repository);
        let pullRequest = selectPullRequest(pullRequests, assignmentName);
        if (!pullRequest) {
            let available = pullRequests
                .map(candidate => `#${candidate.number} "${candidate.title}" [${candidate.headRef}]`)
                .slice(0, 5)
                .join(", ") || "none";
            return skippedResult(student, repository, `no PR matching "${assignmentName}" (available: ${available})`);
        }

        let reviews = await listReviews(repository, pullRequest.number);
        if (!reviews.some(isPublishedReview)) {
            return skippedResult(student, repository, `PR #${pullRequest.number} has no published review`);
        }

        let commentBodies = await listCommentBodies(repository, pullRequest.number);
        if (hasReviewPingMarker(commentBodies)) {
            return skippedResult(student, repository, `PR #${pullRequest.number} was already pinged`);
        }

        let collaborators = await listReadOnlyCollaborators(repository, includeTeams);
        let targets = selectPingTargets(collaborators, [pullRequest.authorLogin, selfLogin]);
        if (!targets.length) {
            return skippedResult(student, repository, `PR #${pullRequest.number} has no read-only collaborator to ping`);
        }

        return {
            student,
            repository,
            status: "ready",
            reason: "",
            pullRequest,
            reviewSummary: summarizeReviews(reviews),
            targets,
            commentBody: buildReviewPingComment({
                mentions: targets,
                pullNumber: pullRequest.number,
                pullTitle: pullRequest.title,
                pullURL: `https://github.com/${repository.owner}/${repository.name}/pull/${pullRequest.number}`,
                bodyTemplate: customBody || undefined,
            }),
        };
    } catch (error) {
        return skippedResult(student, repository, `API error: ${describeError(error)}`);
    }
}

function formatRepository(repository: RepositoryRef): string {
    return `${repository.owner}/${repository.name}`;
}

function printPlan(results: ScanResult[], ready: ScanResult[]) {
    console.log("\n=== Review ping plan ===");
    console.log(`Org: ${organization}  Course: ${courseName}  Section: ${sectionName}  Assignment: ${assignmentName}`);
    console.log(`Team-based access included: ${includeTeams ? "yes" : "no"}`);

    if (ready.length) {
        console.log("");
        console.log("Repository".padEnd(56) + "PR".padEnd(7) + "Review".padEnd(38) + "Ping");
        for (let result of ready) {
            if (!result.pullRequest) {
                continue;
            }
            let repositoryLabel = formatRepository(result.repository);
            let pingLabel = result.targets.map(login => `@${login}`).join(", ");
            console.log(
                repositoryLabel.padEnd(56)
                + `#${result.pullRequest.number}`.padEnd(7)
                + result.reviewSummary.padEnd(38)
                + pingLabel,
            );
        }
    }

    let skipped = results.filter(result => result.status === "skipped");
    if (skipped.length) {
        console.log("\n=== Skipped ===");
        for (let result of skipped) {
            console.log(`- ${formatRepository(result.repository)}: ${result.reason}`);
        }
    }
}

let results: ScanResult[] = [];
let scannedRepositories = new Set<string>();

for (let student of roster.students) {
    let repository = resolveRepository(student, organization, courseName, sectionName);
    let repositoryKey = formatRepository(repository).toLowerCase();
    if (scannedRepositories.has(repositoryKey)) {
        results.push(skippedResult(student, repository, "duplicate roster entry"));
        continue;
    }
    scannedRepositories.add(repositoryKey);
    console.log(`Scanning ${formatRepository(repository)} (${student.fullName})...`);
    results.push(await scanStudent(student));
}

let ready = results.filter(result => result.status === "ready");
printPlan(results, ready);

if (!ready.length) {
    console.log("\nNothing to ping. Exiting.");
    process.exit(0);
}

let firstConfirmation = (prompt(`Post pings to ${ready.length} PR(s)? (yes/no): `) ?? "").toLowerCase();
if (firstConfirmation !== "yes") {
    console.log("Operation cancelled.");
    process.exit(0);
}

console.log("\n=== Comment preview ===");
for (let result of ready) {
    console.log(`\n--- ${formatRepository(result.repository)}#${result.pullRequest?.number} ---`);
    console.log(result.commentBody);
}

let secondConfirmation = (prompt(`This will post ${ready.length} comment(s). Type "yes" to send: `) ?? "").toLowerCase();
if (secondConfirmation !== "yes") {
    console.log("Operation cancelled.");
    process.exit(0);
}

let posted = 0;
let failures: PostFailure[] = [];

for (let result of ready) {
    if (!result.pullRequest) {
        continue;
    }

    let repositoryLabel = formatRepository(result.repository);
    try {
        await octokit.rest.issues.createComment({
            owner: result.repository.owner,
            repo: result.repository.name,
            issue_number: result.pullRequest.number,
            body: result.commentBody,
        });
        posted++;
        console.log(`Posted ping on ${repositoryLabel}#${result.pullRequest.number}`);
    } catch (error) {
        let message = describeError(error);
        failures.push({
            repository: repositoryLabel,
            pullNumber: result.pullRequest.number,
            message,
        });
        console.error(`Failed to post on ${repositoryLabel}#${result.pullRequest.number}: ${message}`);
    }

    await sleep(1000);
}

console.log("\n=== Summary ===");
console.log(`Posted: ${posted}`);
console.log(`Skipped: ${results.length - ready.length}`);
console.log(`Failed: ${failures.length}`);
for (let failure of failures) {
    console.error(`- ${failure.repository}#${failure.pullNumber}: ${failure.message}`);
}

if (failures.length) {
    process.exit(1);
}
