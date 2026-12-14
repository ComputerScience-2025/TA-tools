# import-tools — Grader User Manual

For graders and instructors moving student submissions from Canvas into GitHub for review.

This is a set of local scripts — no server to maintain, and no Canvas/Instructure API integration or special LMS permissions needed. You manually export a CSV roster and a ZIP of submissions from Canvas; the scripts create one private GitHub repository per student and, for each assignment, one branch and pull request per student that graders review on GitHub.

> Work through §3 once per quarter/section, §5 once per assignment. Everything else is reference or recovery.

---

## 1. Before you start (once)

You need:

- [Bun](https://bun.sh) installed.
- A terminal open **inside the `import-tools/` folder** — all relative paths (`roster.json`, `./submissions`, `./repo_base_files`) are relative to it.
- Dependencies installed:

  ```bash
  bun install
  ```

- A `.env` file in `import-tools/`:

  ```dotenv
  GITHUB_TOKEN=<your classic personal access token>
  GITHUB_USERNAME=<GitHub username the token belongs to>
  GITHUB_COMMIT_EMAIL=<email used as commit author for base-file uploads>
  IMPTTOOLS_GH_ORG=<GitHub organization name>
  ```

Token notes:

- Create a **classic** personal access token (GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)) with at least the **`repo`** scope.
- Prefer a token belonging to an **organization owner** account — creating org repos and granting team access is owner-level work. (A non-owner token has not been tested.)
- Set the expiry to **cover at least the whole academic term**, so rotation does not interrupt grading mid-term.
- **Do not share `.env` or the token** — with a classic `repo` token it is effectively access to the account. If another grader needs to run uploads, they create their own token.

Verify the token works:

```bash
bun run src/check-token.ts
```

This prints the account name and the listed scopes.

Student data (`canvas.csv`, `roster*.json`, `submissions/`) contains names, IDs, and student work. Keep it local; these paths are already git-ignored — do not commit or upload them elsewhere.

## 2. GitHub organization (once ever)

Create a new organization, or reuse an existing course organization.

Then set the org's base permissions to **No permissions**:

`https://github.com/organizations/<ORG_NAME>/settings/member_privileges` → **Base permissions: No permissions**

With this setting, org members only see repositories they are explicitly granted access to (a student sees only their own repo; graders see repos via their team). Org owners still see everything. This matters if the org is reused across many class sections.

The account behind your token should be an org owner (see §1).

## 3. Start of quarter (once per section)

Do this for **each section separately**. One roster file covers exactly one course and one section; scripts reject a file that mixes sections.

### 3.1 Export the class roster from Canvas

1. In Canvas, open the course gradebook: `/courses/<ID>/gradebook`
2. Click **Export Entire Gradebook** and download the CSV.
3. Save it in `import-tools/` as `canvas.csv` (any filename works — you will type its path when prompted).
4. If the export includes a test/demo student row, delete that row from the CSV first.

Student GitHub usernames are collected separately (course survey). Keep the survey results handy for §3.4. Optionally, add a `githubUsername` column to `canvas.csv` (header exactly `githubUsername`) before converting — the script preserves it into the roster and the export.

### 3.2 Convert the roster

```bash
bun run roster-convert
```

Prompts:

1. Roster file path — default `canvas.csv`. Type the filename explicitly.
2. Course name — e.g. `CPSC3200`. **Do not leave blank.** No dots, spaces, or slashes: this becomes the first segment of every repo name.
3. Section name — format like `25Fall-01`. **Do not leave blank.**

Output: `<csv filename>.json` next to the input (e.g. `canvas.csv.json`). Rename/copy it to `roster.json` for this section. Rows missing SIS Login ID, Student, or ID are skipped and printed as `Invalid row` — check your student count.

### 3.3 Create student repositories

```bash
bun run setup-repos
```

Prompts: roster path (default `roster.json`), then a confirmation showing **Org / Course / Section**. Read it carefully — type `yes` only if all three are right. Wrong values here are baked into every repo name:

```text
<courseName>.<sectionName>.<studentID>.<userName>
```

For each student the script creates a private repo with an initial `README.md` (existing repos are skipped), and writes the updated roster — including each `repoURL` — to **`roster_updated.json`**.

Expected noise: the script also tries to invite each student using their university email as if it were a GitHub username. If that fails with “user not found”, ignore it — repo creation is what matters; real student access is manual (§3.4).

**From now on, use `roster_updated.json` as the roster** (or replace `roster.json` with it). `upload-base-files` in §3.6 requires `repoURL`, which only exists in the updated file.

### 3.4 Give each student access to their own repo

There is no script for programmatically adding students to their repos. With base permissions set (§2), do this right after setup — invitations expire after **7 days**:

1. Open the student's repo on GitHub: `https://github.com/<ORG>/<repo>`
2. **Settings → Collaborators and teams → Add people**
3. Enter the GitHub username from the survey, role **Read**, and send the invitation.

Track who has been added in the spreadsheet from §3.5. If an invitation expires before the student accepts, remove the pending invitation and add them again.

### 3.5 Export a tracking spreadsheet

```bash
bun run roster-export
```

Prompts: roster path, then output CSV filename (default `roster-converted.csv`). This gives `id, email, userName, fullName, section, repoURL, githubUsername` per student — handy as the checklist for §3.4 and for looking up repos later.

### 3.6 Create the grader team and grant access

1. Open `https://github.com/orgs/<ORG_NAME>/teams` and create a team for this term's graders.
2. Add each grader's GitHub account to the team (they accept the invite).

Then grant the team access to every repo in this section's roster in one run — this avoids inviting each grader repo-by-repo:

```bash
bun run add-collaborator
```

Prompts: roster path → type `team` → team name → role → confirmation (`yes`).

- For **team name**, enter the team's **slug** — the last part of the team URL (`.../teams/<slug>`) — even though the prompt says “GitHub username”.
- For **role**, use `admin` for the grader team.

Re-run this once per section roster, and again later if new repos are added.

### 3.7 (Optional) Upload base files / CI

If you want starter code or CI that auto-tests submissions, place the files in `import-tools/repo_base_files/` first. The folder structure is preserved — e.g. put workflows under `.github/workflows/`.

```bash
bun run upload-base-files
```

Prompts: roster path (must be the updated roster with `repoURL`s), confirm the roster preview, review the file list, confirm again. The script clones each repo, copies the files onto `main`, commits `Update base files`, and pushes. Files at the same path are overwritten; other files in the repo are preserved, and files **removed locally are not deleted remotely** — clean out `repo_base_files/` before each use. If a repo already matches, it is skipped without a commit. The run stops at the first repo error; fix it and re-run.

Run this **before the first submission upload for an assignment**, so assignment branches (created from `main`) include the base files and CI.

---

## 4. Workflow at a glance

| When | Script | Result |
|---|---|---|
| Quarter startup | `roster-convert` → `setup-repos` | Roster JSON + one private repo per student |
| Quarter startup | `add-collaborator` (team, `admin`) | Graders can access all section repos |
| Before first upload | `upload-base-files` (optional) | Starter files / CI on `main` |
| Each assignment | `upload-files` | Branch + PR per student with their files |
| After reviewing | `notify-review` | Pings students that a review is published |

## 5. Each assignment

### 5.1 Get the submissions from Canvas

1. **First, open each student's submission in Canvas and read the comments.** Students note problems there, and files are sometimes split across attempts — if a file only exists in an earlier attempt, you must add it yourself in step 2.
2. On the assignment page, click **Download Submissions** to get the ZIP of all submissions.
3. Unzip it **flat into `import-tools/submissions/`** — files directly in that folder, no enclosing subfolder, and no files from previous assignments. Remove the ZIP afterwards.

Canvas filenames look like:

```text
<studentName>_<studentID>_<fileID>_<actualFilename>
e.g. name_6250004_74500017_SleepyTest.cs
```

Rules:

- The **student ID (2nd field) must stay intact** — it is how files are matched to roster repos. When you swap in or add a file manually, copy a student's existing Canvas filename prefix and change only the part after the third `_`.
- `_LATE_` filenames are handled automatically.
- Suffixes `-1`, `-2`, or a UUID before the extension (e.g. `Player-3.cs`) are stripped automatically — **only for `.cs`, `.cpp`, `.h`**. For other extensions, remove the suffix yourself before uploading.

### 5.2 Preview the filenames

```bash
bun run src/test-filename-parser.ts
```

This lists every file in `./submissions` and the cleaned name it will get. Check the count and names before uploading.

### 5.3 Upload to GitHub

```bash
bun run upload-files
```

Prompts (complete carefully — there is **no final confirmation**, it starts immediately):

1. Roster path — use the updated roster.
2. *Skip upload if branch already exists?*
   - **First upload: `no`** (nothing to skip).
   - **Re-running to finish an interrupted upload: `yes`** — leaves existing branches/PRs untouched.
   - `no` on an existing branch **deletes that branch and recreates it** from `main`. Use `no` **only** for the uniform whole-class redo below — not indented for to replace a single student's upload.
3. Assignment name — a short name with no spaces or slashes, e.g. `P4`. It becomes the branch name, the folder the files land in (`<assignment>/<file>`), and the PR title `Assignment: <name>`. **Use exactly the same name in `notify-review` (§5.4).**

Per student you get commits on branch `<assignment>` containing their files under `<assignment>/`, plus an open PR `Assignment: <assignment>` against `main`. Check a few PRs on GitHub and CI results if configured.

**Do not redo a single student's upload.** Replacing one student's branch gives that student a different PR number from the rest of the class. If only one student's file needs replacing (rare — assignments do not accept late work), handle that student outside GitHub instead of recreating their PR. If many students' files have issues, close the assignment PRs for the whole class (§6, filter `Assignment: <name>`), fix `./submissions/`, then re-run `upload-files` for the whole roster with skip = `no` so everyone's PR number moves together.

If the script stops with `Repository not found for student ID: ...`, one filename's ID field does not match the roster — that file's student is skipped and **all remaining students are not processed**. Fix or remove the offending file (§5.1), then re-run with skip = `yes` so finished students are left alone.

### 5.4 Review, then notify students

Review on GitHub as usual: open the assignment PR, review, and **submit** the review. A draft/pending review does not count.

#### Optional
When reviews are published, ping the students:

```bash
bun run notify-review
```

Prompts: roster path → assignment name (exact branch/PR-title name from §5.3) → custom comment template (leave blank for the default) → *Include team-based read-only access?* (default `no`) → confirm the plan (`yes`) → confirm the exact comment bodies (`yes`).

It pings read-only collaborators of each repo (normally the student; the token owner and the PR author are excluded), and skips — with a printed reason — repos with no matching PR, no published review, no read-only collaborator, or an already-posted ping. Re-running is safe: already-pinged PRs are skipped. Answering `yes` to the team question also pings members of teams that have read-only access (slower).

## 6. Recovery tools (only when something goes wrong)

These are **not** routine end-of-quarter steps — use them when repos/PRs were created wrong (e.g. bad repo structure) or a run must be redone.

### `close-prs` — bulk-close PRs

```bash
bun run close-prs
```

Prompts: roster path → title filter → confirm. It closes **open** PRs whose title contains the filter, e.g. filter `Assignment: P4`, across all repos in the roster. Branches and repos are left intact. For a whole-class redo (§5.3), close every repo's PR for that assignment this way first, then re-run `upload-files` for the whole roster with skip = `no`.

⚠️ An **empty filter matches every open PR**. Type a specific filter.

### `delete_repos.py` — wipe an organization's repos

Recovery only, with the instructor's explicit approval (e.g. repos created with the wrong structure). It lists the org's repos (first 100) and **deletes every listed repo**, asking only once at the start. It prompts for the org name and a personal access token separately from `.env`, and needs Python with `requests` installed.

Before running it: export/backup the roster and anything you must keep, and double-check the org name. Do not run it on a live/shared org just to tidy up.

## 7. Script cheat sheet

| Command (in `import-tools/`) | When | Notes |
|---|---|---|
| `bun run roster-convert` | Quarter start | Canvas gradebook CSV → roster JSON; prompts for CSV path, course, section |
| `bun run setup-repos` | Quarter start | Creates private repos; writes `roster_updated.json` |
| `bun run roster-export` | Quarter start / lookup | Roster → CSV with repo links for spreadsheets |
| `bun run add-collaborator` | Quarter start | Grants a user/team a role on all roster repos (graders: team + `admin`) |
| `bun run upload-base-files` | Before first upload | Pushes `./repo_base_files/` to `main` in every repo |
| `bun run upload-files` | Each assignment | Canvas files in `./submissions/` → branch + PR per student |
| `bun run notify-review` | After reviews | Pings students that their review is published |
| `bun run roster-migrate` | Only if told to | Legacy rosters only: upgrades the file in place to the current schema |
| `bun run src/test-filename-parser.ts` | Before upload | Previews `./submissions` filename cleaning |
| `bun run src/check-token.ts` | Setup check | Prints token account and scopes |
| `bun run make-dummy-files` | Testing only | Creates Canvas-shaped dummy submission files from a template file |
| `bun run close-prs` | Recovery | Bulk-close open PRs matching a title filter |
| `python delete_repos.py` | Recovery only | Deletes all listed repos in an org — see §6 warning |

## 8. Troubleshooting

| Symptom | Cause / action |
|---|---|
| `GITHUB_TOKEN environment variable not set` (or other env var) | Run scripts from `import-tools/` and create `.env` (§1). |
| Roster rejected: “not in the current schema” | Old-format roster — run `bun run roster-migrate` once on that file. |
| Roster rejected: “mixes sections” | One file per section. Split it, or re-export per section (§3). |
| `Invalid row` lines during `roster-convert` | Rows missing SIS Login ID / Student / ID were skipped. Check the student count; fix the CSV and re-run if students are missing. |
| `Repository not found for student ID` during `upload-files` | A filename's 2nd field ≠ roster ID. Fix/remove that file and re-run with skip = `yes` (§5.3). |
| PR/branch creation fails on re-upload | Branch or PR already exists. Answer skip = `yes`. Avoid redo a single student (breaks PR-number alignment); whole-class issues are redone uniformly (§5.3). |
| Student cannot see their repo | Not added manually yet, wrong survey username, or their invitation expired (7 days). Add/re-add them (§3.4). |
| `Repository URL not found for student` in `upload-base-files` | Roster lacks `repoURL` — use `roster_updated.json` from `setup-repos` (§3.3). |
| `upload-base-files` stops on first repo error | Fix that repo (access, token, name) and re-run; up-to-date repos are skipped. |
| Uploaded file still ends in `-1` / UUID | Auto-stripping only covers `.cs/.cpp/.h`. Rename other files before uploading (§5.1). |
| `notify-review` skips a repo | The printed reason says why: no matching PR, no *published* review, already pinged, or no read-only collaborator. |
| Assignment names mismatch between upload and notify | The name must be identical (branch = folder = PR title). Check the printed skip reason for available PRs. |
| Wrong course/section typed at `roster-convert` | Baked into all repo names. Stop and get the instructor's decision before continuing — see recovery tools (§6). |

## 9. Hard rules to remember

- One `roster.json` = one course + one section. Use the `roster_updated.json` from `setup-repos` afterwards.
- Run everything from `import-tools/`; submissions go flat into `./submissions/` for the current assignment; base files go in `./repo_base_files/`.
- Do not rename student repos or edit their names in the roster — the repo-name pattern links every script together.
- Assignment name = branch = folder = PR title, always typed identically.
- Never share `.env` and others tokens; each grader uses their own token.
