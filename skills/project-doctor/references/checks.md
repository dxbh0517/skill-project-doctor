# Doctor checks

| Group | Check | Looks at | Why it matters |
| --- | --- | --- | --- |
| profile | `profile.loads` | the profile file | everything else depends on it |
| layout | `layout.name`, `.path`, `.tier` | main checkout path vs `<code_root>/<tier dir>/<folder>` (works from worktrees) | one obvious place per project; database names derive from the folder |
| git | `git.repo`, `.default_branch`, `.commits` | local refs | the host's production branch and tooling assume it |
| files | `files.readme` | `## Development` heading | a fresh clone or agent knows how to run it |
| | `files.license` | LICENSE vs the tier's licence; `"private": true` for proprietary JS packages | accidental publishing |
| | `files.editorconfig`, `.gitignore.env`, `.gitignore.vercel` | `git check-ignore` | secrets and link files never committed |
| | `files.no_env_tracked` | `git ls-files` | a tracked env file means rotation, not just deletion |
| contract | `contract.scripts` | package.json scripts | hooks and CI call the same names everywhere |
| | `contract.lockfile` | lockfiles present vs the profile's manager | one lockfile, one resolution |
| | `contract.runner`, `.pins` | `mise.toml`/`justfile`/`Makefile` tasks and node pin | setup/dev/check mean the same in every repo |
| hooks | `hooks.config`, `.installed`, `.path` | hook config; the hooks dir git really uses for this checkout (`git rev-parse --git-path hooks`), and leftovers in `core.hooksPath` | worktrees and old husky setups silently skip hooks |
| templates | `templates.drift`, `.starters`, `.source` | conventions-sync's comparison | drift is visible before it causes a different CI result |
| env | `env.local_only`, `env.remote.<VAR>`, `env.pulled_production` | `.env`, `.env.local`, `.env.development*`: hostnames classified as local or a hosted provider; `VERCEL_ENV=production` marks a pulled Production env | local tools and agents must not be able to reach hosted data |
| localdb | `localdb.exists`, `.local`, `.port` | `DATABASE_URL` in `.env.local` is loopback on the profile's port, and the database exists in the local container | setup ran for this checkout/worktree |
| record | `record.log`, `.open_steps`, `.project` | `.project/setup-log.md` rows with failed/pending/manual status | unfinished setup is visible |
| registry | `registry.entry` | the registry file mentions the project | the registry stays the single list |
| github | `github.repo`, `.visibility`, `.default_branch`, `.merge`, `.delete_branch`, `.topics`, `.homepage` | `gh repo view --json ...` | repo settings match the tier |
| | `github.ci_check` | check runs on the default branch head | the hosting gate needs the check to exist |
| | `github.renovate` | renovate config present | dependency PRs keep coming |
| | `github.ruleset` | rulesets where the plan allows them | free private repos are skipped by design |
| hosting | `hosting.linked`, `.project`, `.git`, `.production_branch`, `.node` | `.vercel/project.json`; `vercel api /v9/projects/<p>` | right team, repo, branch and runtime |
| | `hosting.protection` | `ssoProtection` on the project | previews are not public |
| | `hosting.deployment_check` | `vercel project checks <p> --json` | production waits for CI |
| | `hosting.staging` | custom environments | tiers with staging have one |
| | `hosting.env.<VAR>` | env var names and targets (no values): data variables never in Development; one entry spanning Production and Preview is flagged | the classic preview-uses-production leak |
| | `hosting.env.cache_prefix` | `CACHE_PREFIX` exists | previews do not share cache keys |
| data | `data.database` | marketplace store by name | the production database exists and is connected |
| | `data.preview_branching`, `data.protected_branch` | MANUAL: dashboard-only settings with the click-path | not exposed by any API |
| | `data.cache`, `.cache_nonprod` | Upstash database names (parsed in memory; the raw list includes passwords) | production and shared non-production caches exist |

Other hosts and providers: the hosting/data groups print SKIP or MANUAL with
a pointer to the provider reference in hosting-link or data-provision, whose
"Verify" lines are the manual checklist.

## Adding a check

Keep checks read-only, give each a stable id (`group.name`), a one-line
message without values, and a `fix:` that is a command or a skill step.
