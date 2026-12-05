---
name: project-doctor
description: Check that a project still matches the conventions profile and print a pass/fail checklist with the exact fix command for each failure - folder and name, default branch, README, licence, ignored env files, script contract, lockfile, version pins, git hooks installed in this checkout or worktree, template drift, local env files free of hosted hosts, the local database, setup log and registry entry, and (with network) GitHub settings and topics, the CI check, the hosting project's git link, runtime, protection, deployment-check gate, staging environment, env-var scopes, database and cache. Read-only, never prints secrets. Use when the user says "check this project", "is this repo set up right", "doctor", "does this still match my conventions", "verify the new project", "why are my hooks not running", or at the end of new-project and periodically. Not for a multi-provider inventory (infra-audit) or for fixing the issues (the fix commands point at repo-create, hosting-link, data-provision and conventions-sync).
---

# Project doctor

Goal: a one-screen answer to "does this project still match how my projects
are set up?", with a command for every FAIL.

```bash
node <this skill>/scripts/doctor.mjs <repo> --local-only        # no network
node <this skill>/scripts/doctor.mjs <repo>                     # also GitHub, hosting, data
node <this skill>/scripts/doctor.mjs <repo> --only hooks,env    # some groups
node <this skill>/scripts/doctor.mjs <repo> --json              # for scripts
```

It finds the profile like the other skills (`--profile`,
`$NEW_PROJECT_PROFILE`, `~/.config/new-project/profile.yaml`) and the
project's facts in `.project/project.yaml`; for projects created before
new-project it infers name, tier and client from the folder.

Statuses: **PASS**; **FAIL** with `fix:`; **WARN** (works, but not the
convention, or cannot be confirmed); **MANUAL** (only visible in a
dashboard; the line says where to look and what evidence to record);
**SKIP** (not applicable, or a tool is missing). Exit 1 when anything
FAILs. What each check looks at and why:
[references/checks.md](references/checks.md).

## How to use the result

1. Run it and show the output as is.
2. Group the FAILs by owner: repo settings → **repo-create**; hosting →
   **hosting-link**; data → **data-provision**; templates, hooks, contract →
   **conventions-sync**; registry → **project-registry**; env files with
   hosted URLs → **secrets-hygiene** (and rotate if a production secret was
   on disk).
3. Fix with the user's go-ahead (remote changes need it), then re-run only
   the affected groups with `--only`.
4. MANUAL items: ask the user to look (or open the dashboard with them) and
   record the evidence in `.project/setup-log.md` with status `done`.

## Periodic use

Run it across all projects monthly, or after changing the profile:

```bash
for r in <code_root>/*/*/; do [ -d "$r/.git" ] && node <this skill>/scripts/doctor.mjs "$r" --local-only >/dev/null || echo "needs attention: $r"; done
```

Remote checks call `gh` and the hosting CLI per project; run them for the
flagged projects only, to stay inside API rate limits.

## Safety

Read-only: list/get commands only. Environment files and host variables
are reported by variable name and provider class, never by value. The
Upstash CLI's list output contains passwords; the script parses it in
memory and prints names only. Do not paste raw provider output into the
conversation.
