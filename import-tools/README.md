# import-tools

> Graders/instructors: start with the [User Manual](USER_MANUAL.md) — step-by-step usage for quarter setup and per-assignment uploads.

Make sure you have installed [Bun](https://bun.sh) in your system.

To install dependencies:
```bash
bun install
```

## Setup for Each Quarter
Each `roster.json` covers a single course and section: it carries a top-level `courseName`, and every student row carries the same `section`. Scripts only ask for the roster file — the course and section come from it.

Parse Canvas' roster (prompts for the course name and section once, when creating the file)
For `section` use the format "25Fall-01"
```bash
bun run roster-convert
```

Older roster files without a top-level `courseName` are rejected by every script. Migrate such a file in place, once (the course is derived from the students' repository URLs when present):
```bash
bun run roster-migrate
```

To create repositories from class roster:
```bash
bun run setup-repos
```

To grant access to repositories based on team:
```bash
bun run add-collaborator
```

Finally, export the roster with repository links for spreadsheet
```bash
bun run roster-export
```

## Notifying Reviewers That a Review Is Available
To ping the read-only collaborators of each student repository after a review is published on the assignment PR:

```bash
bun run notify-review
```

The tool prompts for the roster file and assignment name, then scans every roster repository for:

1. The PR whose head branch (or `Assignment: <name>` title) matches the assignment.
2. At least one submitted (non-`PENDING`) review on that PR.
3. A collaborator with read-only (`pull`) access, excluding the PR author and the token's own user.

It prints the full plan and skips repositories with no match, no review, no read-only collaborator, or an existing ping. Nothing is posted until you confirm twice: once for the plan, then again for the exact comment bodies. Each comment carries a hidden `<!-- import-tools:review-ping -->` marker, so re-running skips PRs that were already pinged.

Answer `yes` to "Include team-based read-only access?" to also resolve access granted through teams (slower: it lists teams and their members for every repository).

## Uploading Base Files to Repositories
To upload base files (e.g., starter code, assignment templates) to all student repositories:

1. Place the files you want to upload in the `./repo_base_files` directory
2. The directory structure will be preserved when uploading
3. Run the script:
```bash
bun run upload-base-files
```

This will upload the files to the main branch of each student's repository. Existing files in the repository will be preserved, and only files present in `./repo_base_files` will be overwritten.

