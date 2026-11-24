export const REVIEW_PING_MARKER = "<!-- import-tools:review-ping -->";

const READ_ONLY_ROLE_NAMES: ReadonlySet<string> = new Set(["pull", "read"]);

export type PullRequestSummary = {
    number: number;
    title: string;
    headRef: string;
    authorLogin: string | null;
    updatedAt: string;
};

export type ReviewSummary = {
    state: string;
    submittedAt: string | null;
    reviewerLogin: string | null;
};

export type CollaboratorSummary = {
    login: string;
    roleName: string | null;
    canPush: boolean;
};

export type ReviewPingCommentInput = {
    mentions: string[];
    pullNumber: number;
    pullTitle: string;
    pullURL: string;
    bodyTemplate?: string;
};

/**
 * A review is published once GitHub has it in a submitted state. PENDING reviews are drafts
 * that the reviewer has not submitted yet, so they must not count.
 */
export function isPublishedReview(review: ReviewSummary): boolean {
    return review.state.toUpperCase() !== "PENDING" && review.submittedAt !== null;
}

/**
 * Find the PR for an assignment. The head branch is authoritative (upload-files.ts uses the
 * assignment name as the branch), then the "Assignment: <name>" title convention. When several
 * PRs match, the highest PR number wins because that is the newest one.
 */
export function selectPullRequest(pullRequests: PullRequestSummary[], assignmentName: string): PullRequestSummary | null {
    let trimmed = assignmentName.trim();
    if (!trimmed) {
        return null;
    }

    let expectedTitle = `Assignment: ${trimmed}`;
    let matches = pullRequests.filter(pullRequest => pullRequest.headRef === trimmed);
    if (!matches.length) {
        matches = pullRequests.filter(pullRequest => pullRequest.headRef.toLowerCase() === trimmed.toLowerCase());
    }
    if (!matches.length) {
        matches = pullRequests.filter(pullRequest => pullRequest.title === expectedTitle);
    }
    if (!matches.length) {
        matches = pullRequests.filter(pullRequest => pullRequest.title.toLowerCase() === expectedTitle.toLowerCase());
    }
    if (!matches.length) {
        return null;
    }

    return matches.reduce((latest, pullRequest) => pullRequest.number > latest.number ? pullRequest : latest);
}

/**
 * Read-only means pull/read access without push. Admin, maintain, push, and triage all grant
 * more than read.
 */
export function isReadOnlyCollaborator(collaborator: CollaboratorSummary): boolean {
    if (collaborator.canPush) {
        return false;
    }
    if (collaborator.roleName === null) {
        return false;
    }
    return READ_ONLY_ROLE_NAMES.has(collaborator.roleName.toLowerCase());
}

export function selectPingTargets(collaborators: CollaboratorSummary[], excludedLogins: (string | null | undefined)[]): string[] {
    let excluded = new Set(
        excludedLogins
            .filter((login): login is string => typeof login === "string")
            .map(login => login.trim().toLowerCase())
            .filter(login => login.length > 0),
    );

    let targets = new Map<string, string>();
    for (let collaborator of collaborators) {
        if (!isReadOnlyCollaborator(collaborator)) {
            continue;
        }
        let login = collaborator.login.trim();
        if (!login) {
            continue;
        }
        let key = login.toLowerCase();
        if (excluded.has(key) || targets.has(key)) {
            continue;
        }
        targets.set(key, login);
    }

    return [...targets.values()].sort((a, b) => a.localeCompare(b));
}

export function hasReviewPingMarker(commentBodies: (string | null | undefined)[]): boolean {
    return commentBodies.some(body => typeof body === "string" && body.includes(REVIEW_PING_MARKER));
}

export function summarizeReviews(reviews: ReviewSummary[]): string {
    let published = reviews.filter(isPublishedReview);
    if (!published.length) {
        return "no published review";
    }

    let latest = published.reduce((a, b) => (b.submittedAt ?? "") > (a.submittedAt ?? "") ? b : a);
    let reviewer = latest.reviewerLogin ?? "unknown";
    return `${published.length} review(s), latest ${latest.state.toLowerCase()} by ${reviewer}`;
}

/**
 * Build the comment body with the hidden marker so a later run can skip the PR.
 * Custom templates may use {{mentions}}, {{pr}}, {{title}}, and {{url}}.
 */
export function buildReviewPingComment(input: ReviewPingCommentInput): string {
    let mentions = input.mentions.map(login => `@${login}`).join(" ");
    let template = input.bodyTemplate?.trim();

    let body: string;
    if (!template) {
        body = `Heads up ${mentions}: a review has been published on PR #${input.pullNumber} ("${input.pullTitle}").\n\n${input.pullURL}`;
    } else {
        body = template
            .replaceAll("{{mentions}}", mentions)
            .replaceAll("{{pr}}", `#${input.pullNumber}`)
            .replaceAll("{{title}}", input.pullTitle)
            .replaceAll("{{url}}", input.pullURL);
        if (!template.includes("{{mentions}}") && !body.includes("@")) {
            body = `${mentions}\n\n${body}`;
        }
    }

    return `${body.trimEnd()}\n\n${REVIEW_PING_MARKER}`;
}
