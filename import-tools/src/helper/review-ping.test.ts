import { describe, expect, test } from "bun:test";

import {
    REVIEW_PING_MARKER,
    buildReviewPingComment,
    hasReviewPingMarker,
    isPublishedReview,
    isReadOnlyCollaborator,
    selectPingTargets,
    selectPullRequest,
    summarizeReviews,
} from "./review-ping.ts";
import type {CollaboratorSummary, PullRequestSummary, ReviewSummary} from "./review-ping.ts";

function pullRequest(overrides: Partial<PullRequestSummary> = {}): PullRequestSummary {
    return {
        number: 1,
        title: "Assignment: hw2",
        headRef: "hw2",
        authorLogin: "instructor",
        updatedAt: "2026-01-01T00:00:00Z",
        ...overrides,
    };
}

function review(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
    return {
        state: "APPROVED",
        submittedAt: "2026-01-02T00:00:00Z",
        reviewerLogin: "ta1",
        ...overrides,
    };
}

function collaborator(overrides: Partial<CollaboratorSummary> = {}): CollaboratorSummary {
    return {
        login: "ta1",
        roleName: "pull",
        canPush: false,
        ...overrides,
    };
}

describe("isPublishedReview", () => {
    test("accepts submitted reviews", () => {
        expect(isPublishedReview(review())).toBe(true);
        expect(isPublishedReview(review({state: "COMMENTED"}))).toBe(true);
        expect(isPublishedReview(review({state: "CHANGES_REQUESTED"}))).toBe(true);
    });

    test("rejects pending drafts and reviews without a submission time", () => {
        expect(isPublishedReview(review({state: "PENDING"}))).toBe(false);
        expect(isPublishedReview(review({state: "pending"}))).toBe(false);
        expect(isPublishedReview(review({submittedAt: null}))).toBe(false);
    });
});

describe("selectPullRequest", () => {
    test("prefers the head branch match", () => {
        let result = selectPullRequest([
            pullRequest({number: 1, headRef: "hw1", title: "Assignment: hw1"}),
            pullRequest({number: 2, headRef: "hw2", title: "Something else"}),
        ], "hw2");

        expect(result?.number).toBe(2);
    });

    test("falls back to the title convention", () => {
        let result = selectPullRequest([
            pullRequest({number: 3, headRef: "submission", title: "Assignment: hw2"}),
        ], "hw2");

        expect(result?.number).toBe(3);
    });

    test("matches case-insensitively and picks the newest PR", () => {
        let result = selectPullRequest([
            pullRequest({number: 4, headRef: "HW2"}),
            pullRequest({number: 9, headRef: "hw2"}),
        ], "hw2");

        expect(result?.number).toBe(9);
    });

    test("returns null when nothing matches", () => {
        expect(selectPullRequest([pullRequest()], "hw9")).toBeNull();
        expect(selectPullRequest([], "hw2")).toBeNull();
        expect(selectPullRequest([pullRequest()], "   ")).toBeNull();
    });
});

describe("isReadOnlyCollaborator", () => {
    test("accepts pull and read roles without push", () => {
        expect(isReadOnlyCollaborator(collaborator({roleName: "pull"}))).toBe(true);
        expect(isReadOnlyCollaborator(collaborator({roleName: "read"}))).toBe(true);
        expect(isReadOnlyCollaborator(collaborator({roleName: "PULL"}))).toBe(true);
    });

    test("rejects roles that grant more than read", () => {
        expect(isReadOnlyCollaborator(collaborator({roleName: "triage"}))).toBe(false);
        expect(isReadOnlyCollaborator(collaborator({roleName: "push"}))).toBe(false);
        expect(isReadOnlyCollaborator(collaborator({roleName: "maintain"}))).toBe(false);
        expect(isReadOnlyCollaborator(collaborator({roleName: "admin"}))).toBe(false);
        expect(isReadOnlyCollaborator(collaborator({roleName: "pull", canPush: true}))).toBe(false);
        expect(isReadOnlyCollaborator(collaborator({roleName: null}))).toBe(false);
    });
});

describe("selectPingTargets", () => {
    test("keeps only read-only collaborators, excluding authors and self", () => {
        let targets = selectPingTargets([
            collaborator({login: "student"}),
            collaborator({login: "ta1"}),
            collaborator({login: "grader2"}),
            collaborator({login: "pusher", roleName: "push", canPush: true}),
            collaborator({login: "Instructor"}),
            collaborator({login: "me"}),
        ], ["Student", "instructor", "me"]);

        expect(targets).toEqual(["grader2", "ta1"]);
    });

    test("deduplicates and ignores empty logins", () => {
        let targets = selectPingTargets([
            collaborator({login: "ta1"}),
            collaborator({login: "TA1"}),
            collaborator({login: "  "}),
        ], []);

        expect(targets).toEqual(["ta1"]);
    });
});

describe("hasReviewPingMarker", () => {
    test("detects the hidden marker", () => {
        expect(hasReviewPingMarker(["hello", `ping\n\n${REVIEW_PING_MARKER}`])).toBe(true);
    });

    test("ignores unrelated comments", () => {
        expect(hasReviewPingMarker(["hello", null, undefined])).toBe(false);
        expect(hasReviewPingMarker([])).toBe(false);
    });
});

describe("summarizeReviews", () => {
    test("reports the latest published review", () => {
        let summary = summarizeReviews([
            review({state: "COMMENTED", submittedAt: "2026-01-02T00:00:00Z", reviewerLogin: "ta1"}),
            review({state: "APPROVED", submittedAt: "2026-01-03T00:00:00Z", reviewerLogin: "ta2"}),
            review({state: "PENDING", submittedAt: null, reviewerLogin: "ta3"}),
        ]);

        expect(summary).toBe("2 review(s), latest approved by ta2");
    });

    test("handles no published reviews", () => {
        expect(summarizeReviews([review({submittedAt: null})])).toBe("no published review");
    });
});

describe("buildReviewPingComment", () => {
    test("builds the default comment and appends the marker", () => {
        let body = buildReviewPingComment({
            mentions: ["ta1", "grader2"],
            pullNumber: 12,
            pullTitle: "Assignment: hw2",
            pullURL: "https://github.com/org/repo/pull/12",
        });

        expect(body).toContain("Heads up @ta1 @grader2");
        expect(body).toContain("PR #12");
        expect(body).toContain("https://github.com/org/repo/pull/12");
        expect(body.endsWith(REVIEW_PING_MARKER)).toBe(true);
    });

    test("replaces template placeholders", () => {
        let body = buildReviewPingComment({
            mentions: ["ta1"],
            pullNumber: 12,
            pullTitle: "Assignment: hw2",
            pullURL: "https://github.com/org/repo/pull/12",
            bodyTemplate: "{{mentions}} {{pr}} {{title}} {{url}}",
        });

        expect(body).toContain("@ta1 #12 Assignment: hw2 https://github.com/org/repo/pull/12");
        expect(body.endsWith(REVIEW_PING_MARKER)).toBe(true);
    });

    test("prepends mentions when the template has none", () => {
        let body = buildReviewPingComment({
            mentions: ["ta1"],
            pullNumber: 12,
            pullTitle: "Assignment: hw2",
            pullURL: "https://github.com/org/repo/pull/12",
            bodyTemplate: "The review is ready.",
        });

        expect(body.startsWith("@ta1\n\nThe review is ready.")).toBe(true);
        expect(body.endsWith(REVIEW_PING_MARKER)).toBe(true);
    });

    test("does not duplicate mentions when the template already has them", () => {
        let body = buildReviewPingComment({
            mentions: ["ta1"],
            pullNumber: 12,
            pullTitle: "Assignment: hw2",
            pullURL: "https://github.com/org/repo/pull/12",
            bodyTemplate: "Hi @ta1, the review is ready.",
        });

        expect(body.startsWith("Hi @ta1, the review is ready.")).toBe(true);
    });
});
