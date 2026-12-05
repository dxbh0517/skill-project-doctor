# skill-project-doctor

Pass/fail checklist of a project against your profile, with a fix command per failure.

Part of [dxbh-skills](https://github.com/dxbh0517/dxbh-skills). Browse all skills at
[skills.dxbh.dev](https://skills.dxbh.dev).

## What it does

Check that a project still matches the conventions profile and print a pass/fail checklist with the exact fix command for each failure - folder and name, default branch, README, licence, ignored env files, script contract, lockfile, version pins, git hooks installed in this checkout or worktree, template drift, local env files free of hosted hosts, the local database, setup log and registry entry, and (with network) GitHub settings and topics, the CI check, the hosting project's git link, runtime, protection, deployment-check gate, staging environment, env-var scopes, database and cache. Read-only, never prints secrets.

Goal: a one-screen answer to "does this project still match how my projects are set up?", with a command for every FAIL.

## Install

```sh
# 1. skills CLI
npx skills add dxbh0517/skill-project-doctor

# 2. hub installer
git clone https://github.com/dxbh0517/dxbh-skills && ./dxbh-skills/install.sh project-doctor

# 3./4. manual: clone and symlink into your harness's skills folder
git clone https://github.com/dxbh0517/skill-project-doctor
ln -s "$PWD/skill-project-doctor/skills/project-doctor" ~/.claude/skills/project-doctor   # Claude Code
# or ~/.agents/skills/project-doctor, ~/.cursor/skills/project-doctor, ~/.codex/skills/project-doctor
```

## Triggers

Use when the user says "check this project", "is this repo set up right", "doctor", "does this still match my conventions", "verify the new project", "why are my hooks not running", or at the end of new-project and periodically.

Not for a multi-provider inventory (infra-audit) or for fixing the issues (the fix commands point at repo-create, hosting-link, data-provision and conventions-sync).

Works alongside [new-project](https://skills.dxbh.dev/skills/new-project), [conventions-sync](https://skills.dxbh.dev/skills/conventions-sync), [repo-create](https://skills.dxbh.dev/skills/repo-create), [hosting-link](https://skills.dxbh.dev/skills/hosting-link), [data-provision](https://skills.dxbh.dev/skills/data-provision), [infra-audit](https://skills.dxbh.dev/skills/infra-audit) if installed; it does not need them.

## Requirements

- `node>=20`
- `git`
- `gh and hosting CLI (optional)`
- Harnesses: Claude Code, Codex, Cursor, T3 Code.

## Privacy

`scripts/doctor.mjs --local-only` makes no network calls. Without it, it runs read-only `gh` and hosting CLI queries. Findings name variables and hosts, never secret values.

## Development

```sh
python3 tools/check_skill.py
bash tests/run.sh
```

## License

MIT
