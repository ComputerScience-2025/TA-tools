import {get} from "svelte/store";

import {Octokit, RequestError} from "octokit";

import {GITHUB_PAT} from "$lib/stores";

let octokit = new Octokit({
    auth: get(GITHUB_PAT),
});

// TODO: pagination
export const GitHubWrapper = {
    analyzePullRequestLink: (url: string) => {
        let urlObj = new URL(url);
        let pathParts = urlObj.pathname.split("/").filter(part => part.length > 0);
        let idx: {
            ownerIdx: number,
            repoIdx: number,
            pullRequestIdx: number,
        };
        switch (urlObj.hostname) {
            case "github.com":
                if (pathParts.length < 4 || pathParts[2] !== "pull") {
                    throw new Error("Invalid pull request URL: not a Pull Request");
                }
                idx = {
                    ownerIdx: 0,
                    repoIdx: 1,
                    pullRequestIdx: 3,
                };
                break;
            case "vscode.dev":
                if (pathParts.length < 5 || pathParts[0] !== "github" || pathParts[3] !== "pull") {
                    throw new Error("Invalid pull request URL: not a Pull Request");
                }
                idx = {
                    ownerIdx: 1,
                    repoIdx: 2,
                    pullRequestIdx: 4,
                };
                break;
            default:
                throw new Error("Invalid pull request URL: unsupported hostname");
        }
        
        let owner = pathParts[idx.ownerIdx];
        let repo = pathParts[idx.repoIdx];
        let pull_number = parseInt(pathParts[idx.pullRequestIdx]);
        if (isNaN(pull_number)) {
            throw new Error("Invalid pull request number (unable to parse as an integer)");
        }
        return {owner, repo, pull_number};
    },
    listReviews: async (owner: string, repo: string, pull_number: number): Promise<GitHubPullRequestReviewEntry[]> => {
        let resp =  await octokit.rest.pulls.listReviews({
            owner,
            repo,
            pull_number,
            per_page: 100,
        });
        
        return resp.data.map(review => ({
            review_id:  review.id,
            person: review.user?.login || "unknown",
            status: review.state,
            content: review.body || "",
        }));
    },
    listCommentsForReview: async (owner: string, repo: string, pull_number: number, review_id: number): Promise<GitHubPullRequestReviewCommentEntry[]> => {
        return (await octokit.rest.pulls.listCommentsForReview({
            owner,
            repo,
            pull_number,
            review_id: review_id,
            per_page: 100,
        })).data.map(comment => ({
            review_id: review_id,
            comment_id: comment.id,
            person: comment.user?.login || "unknown",
            content: comment.body || "",
            filepath: comment.path || "unknown",
        }));
    },
    checkTokenLiveness: async (token: string): Promise<GitHubTokenLiveness> => {
        // A fresh client per check: the module-level `octokit` above captures the token at import
        // time, so it would verify whatever token was loaded with the page.
        let client = new Octokit({
            auth: token,
        });

        try {
            let resp = await client.rest.users.getAuthenticated();
            let scopes = (resp.headers["x-oauth-scopes"] || "")
                .split(",")
                .map(scope => scope.trim())
                .filter(scope => scope.length > 0);
            return {state: "alive", scopes};
        } catch (e) {
            // 401 means GitHub rejected the credential: expired, revoked, or mistyped.
            // Anything else (rate limit, network, CORS) leaves the token unverified.
            if (e instanceof RequestError && e.status === 401) {
                return {state: "rejected", status: 401, message: e.message};
            }

            let status = e instanceof RequestError ? e.status : undefined;
            let message = e instanceof Error ? e.message : String(e);
            return {state: "unknown", message: status === undefined ? message : `HTTP ${status}: ${message}`};
        }
    }
}

export type GitHubTokenLiveness =
    | {state: "alive", scopes: string[]}
    | {state: "rejected", status: number, message: string}
    | {state: "unknown", message: string};

export type GitHubPullRequestReviewEntry = {
    review_id: number,
    person: string,
    status: string,
    content: string,
}

export type GitHubPullRequestReviewCommentEntry = {
    review_id: number,
    comment_id: number,
    person: string,
    content: string,
    filepath: string,
}
