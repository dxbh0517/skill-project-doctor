#!/usr/bin/env node
// doctor.mjs: check that a project still matches the conventions profile.
// Read-only: it runs list/get commands only and never prints secret values
// (environment files and host variables are reported by variable name).
//
// Usage: node doctor.mjs [repo] [--local-only] [--only group,group] [--profile <file>] [--json]
// Groups: profile layout git files contract hooks templates env localdb record registry
//         github hosting data        (the last three need network and logged-in CLIs)
// Exit: 0 no FAIL, 1 at least one FAIL, 2 usage/profile error.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { findProfile, loadProfile, parseYaml, expandHome, get, fill, nameVars } from "./profile-lib.mjs";

const argv = process.argv.slice(2);
if (argv.includes("-h") || argv.includes("--help")) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 9).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const localOnly = argv.includes("--local-only");
const json = argv.includes("--json");
const only = opt("--only")?.split(",");
const repoArg = argv.find((a, i) => !a.startsWith("--") && !["--profile", "--only"].includes(argv[i - 1])) || ".";
const repo = path.resolve(expandHome(repoArg));
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILLS = path.resolve(HERE, "..", "..");

const found = findProfile(opt("--profile"));
if (!found) { console.error("doctor: no profile (pass --profile or set NEW_PROJECT_PROFILE)"); process.exit(2); }
let P;
try { P = loadProfile(found.path); } catch (e) { console.error(`doctor: profile does not parse: ${e.message}`); process.exit(2); }

const results = [];
const REMOTE = new Set(["github", "hosting", "data"]);
const want = (g) => (!only || only.includes(g)) && !(localOnly && REMOTE.has(g));
const add = (status, id, msg, fix) => results.push({ status, id, msg, fix });
const pass = (id, m) => add("PASS", id, m);
const fail = (id, m, fix) => add("FAIL", id, m, fix);
const warn = (id, m, fix) => add("WARN", id, m, fix);
const skip = (id, m) => add("SKIP", id, m);
const manual = (id, m) => add("MANUAL", id, m);

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: opts.timeout ?? 30000, cwd: opts.cwd ?? repo, stdio: ["ignore", "pipe", "pipe"] });
  return { ok: !r.error && r.status === 0, out: (r.stdout || "").trim(), missing: r.error?.code === "ENOENT" };
}
const has = (cmd) => !sh(cmd, ["--version"], { timeout: 10000 }).missing;
const jsonOf = (r) => { try { return r.ok ? JSON.parse(r.out) : null; } catch { return null; } };
const exists = (rel) => fs.existsSync(path.join(repo, rel));
const read = (rel) => (exists(rel) ? fs.readFileSync(path.join(repo, rel), "utf8") : "");

if (!fs.existsSync(repo)) { console.error(`doctor: ${repo} not found`); process.exit(2); }

// Project facts: .project/project.yaml (written by new-project), else inferred.
const logDir = get(P, "setup_log.dir", ".project");
let rec = {};
try { if (exists(`${logDir}/project.yaml`)) rec = parseYaml(read(`${logDir}/project.yaml`)); } catch (e) { warn("record.project", `${logDir}/project.yaml does not parse: ${e.message}`); }
const top = sh("git", ["rev-parse", "--show-toplevel"]);
const commonDir = sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
const mainCheckout = commonDir.ok ? path.dirname(commonDir.out) : repo;
const name = rec.name || path.basename(mainCheckout);
const codeRoot = fs.existsSync(expandHome(get(P, "paths.code_root", ""))) ? fs.realpathSync(expandHome(get(P, "paths.code_root"))) : null;
const realMain = fs.existsSync(mainCheckout) ? fs.realpathSync(mainCheckout) : mainCheckout;
const tiers = get(P, "paths.tiers", {});
let tier = rec.tier;
let client = rec.client || "";
if (!tier && codeRoot && realMain.startsWith(codeRoot + path.sep)) {
  const rel = path.relative(codeRoot, path.dirname(realMain));
  for (const [t, d] of Object.entries(tiers)) {
    const re = new RegExp("^" + String(d.dir).replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace("\\{client\\}", "([^/]+)").replace(/\{client\}/, "([^/]+)") + "$");
    const m = rel.match(re);
    if (m) { tier = t; client = m[1] || ""; break; }
  }
}
const T = tiers[tier] || {};
const vars = nameVars(name, { tier, client, owner: get(P, "git.owner") });
const envs = rec.environments || T.environments || [];
const hasStaging = envs.includes("staging");
const usesDb = rec.database ? rec.database !== "none" : exists("prisma") || exists("drizzle.config.ts") || /DATABASE_URL/.test(read(".env.example"));
const usesCache = rec.cache ? rec.cache !== "none" : /UPSTASH_REDIS|REDIS_URL/.test(read(".env.example"));
const hostProv = rec.hosting?.provider || (envs.some((e) => e !== "local") ? get(P, "hosting.provider", "none") : "none");
const scope = rec.hosting?.scope || get(P, "hosting.scope", "");
const hostingProject = rec.hosting?.project || fill(get(P, "naming.hosting_project", "{name}"), vars);
const ghRepo = (rec.repo || "").includes(":") ? rec.repo.split(":")[1] : `${get(P, "git.owner")}/${fill(get(P, "naming.repo", "{name}"), vars)}`;
const branch = get(P, "git.default_branch", "main");
const checkName = get(P, "ci.check_name", "verify");

// ---------------- profile ----------------
if (want("profile")) pass("profile.loads", `${found.path} (${found.source})`);

// ---------------- layout ----------------
if (want("layout")) {
  const re = new RegExp(get(P, "naming.pattern", ".*"));
  if (re.test(name)) pass("layout.name", `"${name}" matches naming.pattern`);
  else fail("layout.name", `"${name}" does not match ${get(P, "naming.pattern")}`, "rename with project-registry's move/rename procedure");
  if (!codeRoot) warn("layout.root", `code root ${get(P, "paths.code_root")} not found`);
  else if (!tier) fail("layout.tier", `${realMain} is not inside a tier folder of ${get(P, "paths.code_root")}`, "move it with project-registry (it updates worktrees, agent tools and database names)");
  else {
    const expected = path.join(codeRoot, fill(T.dir, vars), fill(get(P, "naming.folder", "{name}"), vars));
    if (realMain === expected) pass("layout.path", `${path.relative(codeRoot, realMain)} (tier ${tier})`);
    else fail("layout.path", `expected ${path.relative(codeRoot, expected)}, found ${path.relative(codeRoot, realMain)}`, "move with project-registry");
  }
  if (top.ok && fs.realpathSync(top.out) !== realMain) pass("layout.worktree", "running in a linked worktree; checks use the main checkout's name");
}

// ---------------- git ----------------
if (want("git")) {
  if (!top.ok) fail("git.repo", "not a git repository", `git -C ${repoArg} init -b ${branch}`);
  else {
    pass("git.repo", "git repository");
    if (sh("git", ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).ok || sh("git", ["rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}`]).ok) pass("git.default_branch", `${branch} exists`);
    else {
      const cur = sh("git", ["symbolic-ref", "--short", "HEAD"]).out;
      fail("git.default_branch", `no ${branch} branch (current: ${cur || "detached"})`, `git branch -m ${cur || "<branch>"} ${branch}   # and on the host: gh repo edit ${ghRepo} --default-branch ${branch}`);
    }
    if (!sh("git", ["rev-parse", "--verify", "-q", "HEAD"]).ok) warn("git.commits", "no commits yet", `git commit -m "${fill(get(P, "git.first_commit_message", "chore: initial commit"), vars)}"`);
  }
}

// ---------------- files ----------------
if (want("files")) {
  /^##+ Development/m.test(read("README.md")) ? pass("files.readme", "README has a Development section") : fail("files.readme", "README.md missing or has no '## Development' section", "add one from repo-create's assets/README-development.md");
  const lic = rec.license || T.license || get(P, "license.default");
  if (["proprietary", "none"].includes(lic)) {
    const pkg = read("package.json");
    if (lic === "proprietary" && pkg && !/"private"\s*:\s*true/.test(pkg)) warn("files.license", 'proprietary project without "private": true in package.json (could be published by accident)', "pnpm pkg set private=true license=UNLICENSED");
    else pass("files.license", `${lic}: no open-source LICENSE expected`);
  } else if (exists("LICENSE") || exists("LICENSE.md")) pass("files.license", `LICENSE present (profile: ${lic})`);
  else fail("files.license", `no LICENSE (profile: ${lic})`, `copy repo-create's assets/LICENSE-MIT and fill year/holder`);
  exists(".editorconfig") ? pass("files.editorconfig", ".editorconfig present") : warn("files.editorconfig", ".editorconfig missing", "copy repo-create's assets/editorconfig");
  if (top.ok) {
    sh("git", ["check-ignore", "-q", ".env.local"]).ok ? pass("files.gitignore.env", ".env.local is ignored") : fail("files.gitignore.env", ".env.local is not ignored", "echo '.env*.local' >> .gitignore");
    if (hostProv === "vercel") sh("git", ["check-ignore", "-q", ".vercel"]).ok ? pass("files.gitignore.vercel", ".vercel is ignored") : fail("files.gitignore.vercel", ".vercel is not ignored", "echo '.vercel' >> .gitignore");
    const tracked = sh("git", ["ls-files"]).out.split("\n").filter((f) => /(^|\/)\.env(\.[^/]*)?$/.test(f) && !/\.(example|sample|template)$/.test(f));
    tracked.length ? fail("files.no_env_tracked", `env files tracked by git: ${tracked.join(", ")}`, "git rm --cached <file>; then rotate anything it contained (secrets-hygiene)") : pass("files.no_env_tracked", "no env files tracked");
  }
}

// ---------------- contract ----------------
if (want("contract")) {
  const pm = get(P, "toolchain.package_manager");
  const runner = get(P, "toolchain.task_runner");
  const pkg = (() => { try { return JSON.parse(read("package.json") || "null"); } catch { return null; } })();
  if (pkg) {
    const needed = ["dev", "lint", "typecheck", "test:unit", "test:int", "test:e2e"].concat(usesDb ? ["db:migrate", "db:deploy", "db:seed", "db:check"] : []);
    const missing = needed.filter((s) => !pkg.scripts?.[s]);
    missing.length ? fail("contract.scripts", `package.json lacks: ${missing.join(", ")}`, "add them (honest stubs are fine): see project-bootstrap's task contract") : pass("contract.scripts", "script contract complete");
    const locks = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb", "bun.lock"].filter(exists);
    const expectLock = { pnpm: "pnpm-lock.yaml", npm: "package-lock.json", yarn: "yarn.lock", bun: ["bun.lockb", "bun.lock"] }[pm];
    if (locks.length > 1) fail("contract.lockfile", `several lockfiles: ${locks.join(", ")}`, `keep only ${[].concat(expectLock).join(" or ")}`);
    else if (!locks.length) warn("contract.lockfile", "no lockfile yet", `${pm} install`);
    else if (![].concat(expectLock).includes(locks[0])) fail("contract.lockfile", `${locks[0]} but the profile says ${pm}`, "switch package manager with project-bootstrap");
    else pass("contract.lockfile", locks[0]);
  }
  const runnerFile = { mise: "mise.toml", just: "justfile", make: "Makefile" }[runner];
  if (runnerFile) {
    const txt = read(runnerFile);
    if (!txt) fail("contract.runner", `${runnerFile} missing`, "conventions-sync applies it from the templates");
    else {
      const tasksMissing = ["setup", "dev", "check"].filter((t) => !(runner === "mise" ? new RegExp(`\\[tasks\\.("?)${t}\\1\\]`) : new RegExp(`^${t}\\s*:`, "m")).test(txt));
      tasksMissing.length ? fail("contract.runner", `${runnerFile} lacks tasks: ${tasksMissing.join(", ")}`, "re-sync templates (conventions-sync)") : pass("contract.runner", `${runnerFile} has setup, dev, check`);
      const node = get(P, "toolchain.versions.node");
      if (runner === "mise" && node) new RegExp(`^node\\s*=\\s*"${node}`, "m").test(txt) ? pass("contract.pins", `node ${node} pinned`) : fail("contract.pins", `mise.toml does not pin node ${node}`, `mise use node@${node}`);
    }
  }
}

// ---------------- hooks ----------------
if (want("hooks")) {
  const tool = get(P, "toolchain.hooks", "none");
  const cfg = { lefthook: ["lefthook.yml", "lefthook.yaml", ".lefthook.yml"], husky: [".husky"], "pre-commit": [".pre-commit-config.yaml"] }[tool] || [];
  if (tool === "none") skip("hooks.config", "profile has no hook tool");
  else if (!cfg.some(exists)) fail("hooks.config", `no ${tool} config`, "conventions-sync applies it from the templates");
  else {
    pass("hooks.config", `${tool} config present`);
    const hp = sh("git", ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
    const pre = hp.ok ? path.join(hp.out, "pre-commit") : "";
    const body = pre && fs.existsSync(pre) ? fs.readFileSync(pre, "utf8") : "";
    const marker = { lefthook: /lefthook/i, husky: /husky|\.husky/, "pre-commit": /pre-commit/ }[tool];
    const inst = get(P, "local_services.scripts.hooks_install");
    if (body && marker.test(body)) pass("hooks.installed", `${tool} pre-commit hook installed in this checkout (${path.relative(repo, pre) || pre})`);
    else fail("hooks.installed", `${tool} hooks are not installed for this checkout${body ? " (another tool owns pre-commit)" : ""}`, inst ? `${inst} .` : tool === "lefthook" ? "lefthook install" : tool === "husky" ? "pnpm exec husky" : "pre-commit install");
    const hooksPath = sh("git", ["config", "--get-all", "core.hooksPath"]).out;
    if (hooksPath && tool !== "husky" && /husky/.test(hooksPath)) warn("hooks.path", `core.hooksPath=${hooksPath} is left over from husky; lefthook hooks never run`, inst ? `${inst} --reset .` : "lefthook install --reset-hooks-path");
  }
}

// ---------------- templates ----------------
if (want("templates")) {
  // conventions-sync is a separate skill: next to this one, in an agent skills
  // folder, or in the dxbh-skills installer's checkout folder.
  const home = process.env.HOME || "";
  const rel = path.join("conventions-sync", "scripts", "sync-templates.mjs");
  const candidates = [
    path.join(SKILLS, rel),
    ...[".agents/skills", ".claude/skills", ".codex/skills", ".cursor/skills"].map((d) => path.join(home, d, rel)),
    path.join(expandHome(process.env.DXBH_SKILLS_HOME || "~/.local/share/dxbh-skills"), "skill-conventions-sync", "skills", rel),
  ];
  const sync = candidates.find((c) => fs.existsSync(c));
  if (!sync) skip("templates.drift", "conventions-sync skill not installed");
  else {
    const r = sh(process.execPath, [sync, repo, "--json", "--profile", found.path]);
    const j = (() => { try { return JSON.parse(r.out); } catch { return null; } })();
    if (!j) warn("templates.drift", "could not compare templates");
    else {
      const bad = j.results.filter((x) => x.mode === "managed" && ["differs", "missing"].includes(x.status));
      const src = j.results.filter((x) => x.status === "source-missing");
      const start = j.results.filter((x) => x.mode === "starter" && x.status === "missing");
      bad.length ? fail("templates.drift", `managed files out of sync: ${bad.map((x) => `${x.dest} (${x.status})`).join(", ")}`, `node ${sync} ${repoArg}   # review, then --write`) : pass("templates.drift", "managed templates in sync");
      if (start.length) warn("templates.starters", `starter files never copied: ${start.map((x) => x.dest).join(", ")}`, `node ${sync} ${repoArg} --write`);
      if (src.length) warn("templates.source", `templates missing at source: ${src.map((x) => x.src).join(", ")}`);
    }
  }
}

// ---------------- env (names only) ----------------
const REMOTE_HOSTS = [[/\.neon\.tech$/, "neon"], [/supabase\.(co|com)$/, "supabase"], [/psdb\.cloud$|planetscale/, "planetscale"], [/upstash\.io$/, "upstash"], [/rds\.amazonaws\.com$/, "aws-rds"], [/redis(labs)?\.(cloud|com)$/, "redis-cloud"], [/\.render\.com$/, "render"], [/\.(railway\.app|rlwy\.net)$/, "railway"], [/turso\.io$/, "turso"]];
const isLocal = (h) => /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|\[::1\]|host\.docker\.internal|[a-z0-9-]+\.localhost)$/.test(h);
function envFile(rel) {
  const out = {};
  for (const line of read(rel).split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}
if (want("env")) {
  const files = [".env", ".env.local", ".env.development", ".env.development.local"].filter(exists);
  if (!exists(".env.local") && (usesDb || usesCache)) warn("env.local_file", ".env.local missing", "run the setup task (it creates .env.local from .env.example)");
  let remote = 0;
  for (const f of files) {
    const e = envFile(f);
    if (/^production$/i.test(e.VERCEL_ENV || "") || /^production$/i.test(e.VERCEL_TARGET_ENV || "")) { fail(`env.pulled_production`, `${f} is a pull of the Production environment (VERCEL_ENV=production)`, `delete it, then: ${get(P, "secrets.pull_command") || "pull Development only"} && the setup task`); remote++; }
    for (const [k, v] of Object.entries(e)) {
      if (!v || !/(URL|HOST|DSN|URI)$/.test(k)) continue;
      let h = "";
      try { h = new URL(v.includes("://") ? v : `x://${v}`).hostname.toLowerCase(); } catch { continue; }
      if (!h || isLocal(h)) continue;
      const prov = REMOTE_HOSTS.find(([re]) => re.test(h));
      if (prov) { fail(`env.remote.${k}`, `${f}: ${k} points at a hosted ${prov[1]} service`, "local work uses local services: re-run the setup task or setup-env; never copy hosted URLs into local files"); remote++; }
    }
  }
  if (files.length && !remote) pass("env.local_only", `no hosted database/cache hosts in ${files.join(", ")}`);
  if (!files.length) skip("env.local_only", "no env files");
}

// ---------------- local database ----------------
if (want("localdb")) {
  const pg = get(P, "local_services.postgres", {});
  const url = envFile(".env.local").DATABASE_URL;
  if (!usesDb) skip("localdb.exists", "project has no database");
  else if (!url) warn("localdb.exists", "DATABASE_URL not set in .env.local", "run the setup task");
  else {
    let u;
    try { u = new URL(url); } catch { u = null; }
    const db = u ? decodeURIComponent(u.pathname.replace(/^\//, "")) : "";
    if (!u || !isLocal(u.hostname)) fail("localdb.local", "DATABASE_URL in .env.local is not a local host", "run the setup task");
    else if (pg.port && Number(u.port || 5432) !== Number(pg.port)) warn("localdb.port", `DATABASE_URL uses port ${u.port || 5432}, profile's local Postgres is ${pg.port}`);
    else if (pg.container && has("docker")) {
      const r = sh("docker", ["exec", pg.container, "psql", "-U", pg.user || "postgres", "-d", "postgres", "-tAc", `select 1 from pg_database where datname = '${db.replace(/'/g, "''")}'`], { timeout: 15000 });
      if (!r.ok) warn("localdb.exists", `could not reach ${pg.container}`, `docker compose -f ${get(P, "local_services.compose_file")} up -d --wait`);
      else r.out === "1" ? pass("localdb.exists", `local database ${db} exists on ${u.hostname}:${u.port || 5432}`) : fail("localdb.exists", `local database ${db} does not exist`, get(P, "local_services.scripts.ensure_db") ? `${get(P, "local_services.scripts.ensure_db")} .` : "ensure-db.sh .");
    } else skip("localdb.exists", "no container configured or docker unavailable");
  }
}

// ---------------- record ----------------
if (want("record")) {
  const log = `${logDir}/setup-log.md`;
  if (!exists(log)) warn("record.log", `${log} missing (projects created before new-project have none)`, `bash <new-project skill>/scripts/setup-log.sh init . ${name}`);
  else {
    const rows = read(log).split("\n").filter((l) => /^\| \d{4}-/.test(l)).map((l) => l.split(" | ").map((c) => c.trim()));
    const last = {};
    for (const r of rows) last[r[1]] = r[2];
    const open = Object.entries(last).filter(([, s]) => ["failed", "pending", "manual"].includes(s));
    open.length ? warn("record.open_steps", `steps not finished: ${open.map(([k, s]) => `${k}=${s}`).join(", ")}`, "finish them, then record them as done") : pass("record.log", `${rows.length} step(s) logged, none open`);
  }
  exists(`${logDir}/project.yaml`) ? pass("record.project", `${logDir}/project.yaml present`) : warn("record.project", `${logDir}/project.yaml missing`, "new-project's plan.mjs --record writes it");
}

// ---------------- registry ----------------
if (want("registry")) {
  const reg = expandHome(get(P, "registry.file", ""));
  if (!reg) skip("registry.entry", "no registry in profile");
  else if (!fs.existsSync(reg)) fail("registry.entry", `${get(P, "registry.file")} does not exist`, "create it with the project-registry skill");
  else {
    const txt = fs.readFileSync(reg, "utf8");
    new RegExp(`(name:\\s*"?${name}"?\\s*$|\\|\\s*\\[?${name}\\]?\\s*\\|)`, "m").test(txt) ? pass("registry.entry", `${name} listed in ${get(P, "registry.file")}`) : fail("registry.entry", `${name} not in ${get(P, "registry.file")}`, "add it with the project-registry skill");
  }
}

// ---------------- github ----------------
if (want("github")) {
  if (get(P, "git.host") !== "github") skip("github", "git host is not GitHub");
  else if (!has("gh")) skip("github", "gh not installed");
  else {
    const v = jsonOf(sh("gh", ["repo", "view", ghRepo, "--json", "visibility,defaultBranchRef,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,repositoryTopics,homepageUrl,isArchived"]));
    if (!v) fail("github.repo", `${ghRepo} not found or not accessible`, "repo-create creates it");
    else {
      pass("github.repo", `${ghRepo} (${v.visibility.toLowerCase()})`);
      const wantVis = (rec.visibility || T.visibility || "private").toUpperCase();
      v.visibility === wantVis ? pass("github.visibility", wantVis.toLowerCase()) : warn("github.visibility", `${v.visibility.toLowerCase()} but tier ${tier} defaults to ${wantVis.toLowerCase()}`);
      v.defaultBranchRef?.name === branch ? pass("github.default_branch", branch) : fail("github.default_branch", `default branch is ${v.defaultBranchRef?.name}`, `gh repo edit ${ghRepo} --default-branch ${branch}`);
      if (get(P, "git.merge.squash_only")) (v.squashMergeAllowed && !v.mergeCommitAllowed && !v.rebaseMergeAllowed) ? pass("github.merge", "squash only") : fail("github.merge", "merge commits or rebase merges are allowed", `gh repo edit ${ghRepo} --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false`);
      if (get(P, "git.merge.delete_branch_on_merge")) v.deleteBranchOnMerge ? pass("github.delete_branch", "head branches deleted on merge") : fail("github.delete_branch", "head branches are kept after merge", `gh repo edit ${ghRepo} --delete-branch-on-merge`);
      const have = (v.repositoryTopics || []).map((t) => t.name);
      const need = (T.topics || []).map((t) => fill(t, vars));
      const lack = need.filter((t) => !have.includes(t));
      lack.length ? fail("github.topics", `missing topics: ${lack.join(", ")}`, `gh repo edit ${ghRepo}${lack.map((t) => ` --add-topic ${t}`).join("")}`) : pass("github.topics", need.join(", ") || "none required");
      if (hostProv !== "none") v.homepageUrl ? pass("github.homepage", v.homepageUrl) : warn("github.homepage", "no homepage URL", `gh repo edit ${ghRepo} --homepage https://<production-domain>`);
      if (get(P, "ci.provider") === "github-actions") {
        const runs = jsonOf(sh("gh", ["api", `repos/${ghRepo}/commits/${branch}/check-runs`]));
        const names = (runs?.check_runs || []).map((c) => c.name);
        names.includes(checkName) ? pass("github.ci_check", `${checkName} ran on ${branch}`) : fail("github.ci_check", `${checkName} has not run on ${branch}'s head`, `push a commit; check .github/workflows/${get(P, "ci.template", "verify.yml")}`);
      }
      if (get(P, "git.dependency_updates") === "renovate") exists("renovate.json") || exists(".github/renovate.json") ? pass("github.renovate", "renovate config present") : fail("github.renovate", "no renovate.json", "conventions-sync applies it");
      const prot = v.visibility === "PUBLIC" || get(P, "git.plan") !== "free";
      if (prot && get(P, "git.branch_protection") !== "none") {
        const rs = jsonOf(sh("gh", ["api", `repos/${ghRepo}/rulesets`]));
        (rs || []).length ? pass("github.ruleset", `${rs.length} ruleset(s)`) : fail("github.ruleset", "no ruleset on a repo whose plan allows one", `gh api -X POST repos/${ghRepo}/rulesets --input <repo-create skill>/assets/ruleset-default-branch.json`);
      } else skip("github.ruleset", "free plan + private repo: production is gated by the host instead");
    }
  }
}

// ---------------- hosting ----------------
if (want("hosting")) {
  if (hostProv !== "vercel") skip("hosting", hostProv === "none" ? "no hosting for this tier" : `${hostProv}: follow hosting-link's references/${hostProv}.md verify list`);
  else if (!has("vercel")) skip("hosting", "vercel CLI not installed");
  else {
    const sc = scope ? ["--scope", scope] : [];
    const link = (() => { try { return JSON.parse(read(".vercel/project.json")); } catch { return null; } })();
    link ? pass("hosting.linked", `.vercel/project.json present${link.projectName ? ` (${link.projectName})` : ""}`) : warn("hosting.linked", "folder not linked", `vercel link --yes --project ${hostingProject} --scope ${scope}`);
    const pj = jsonOf(sh("vercel", ["api", `/v9/projects/${hostingProject}`, "--raw", ...sc], { timeout: 60000 }));
    if (!pj) fail("hosting.project", `${hostingProject} not found in ${scope}`, "hosting-link creates it");
    else {
      pass("hosting.project", `${hostingProject} in ${scope}`);
      pj.link?.repo ? pass("hosting.git", `connected to ${pj.link.org || pj.link.repoOwner || ""}/${pj.link.repo}; production branch ${pj.link.productionBranch}`) : fail("hosting.git", "no git repository connected", `vercel git connect https://github.com/${ghRepo}.git --scope ${scope}`);
      if (pj.link?.productionBranch && pj.link.productionBranch !== get(P, "hosting.production_branch", branch)) fail("hosting.production_branch", `production branch is ${pj.link.productionBranch}`, "Settings > Environments > Production > Branch Tracking");
      const nv = get(P, "hosting.node_version");
      if (nv) pj.nodeVersion === nv ? pass("hosting.node", nv) : fail("hosting.node", `Node ${pj.nodeVersion}, profile says ${nv}`, `vercel project update ${hostingProject} --node-version ${nv} --scope ${scope}`);
      if (get(P, "hosting.preview_protection", "standard") !== "none") pj.ssoProtection ? pass("hosting.protection", `deployment protection: ${pj.ssoProtection.deploymentType}`) : fail("hosting.protection", "previews are public", `vercel project protection enable ${hostingProject} --sso --scope ${scope}`);
      if (get(P, "hosting.features.deployment_checks") === true) {
        const ck = sh("vercel", ["project", "checks", hostingProject, "--json", ...sc], { timeout: 60000 });
        ck.ok && ck.out.includes(checkName) ? pass("hosting.deployment_check", `production waits for ${checkName}`) : fail("hosting.deployment_check", `no deployment check named ${checkName}`, "Settings > Deployment Checks > Add > GitHub > " + checkName);
      }
      if (hasStaging && get(P, "hosting.features.custom_environments") === true) {
        const ce = jsonOf(sh("vercel", ["api", `/v9/projects/${hostingProject}/custom-environments`, "--raw", ...sc], { timeout: 60000 }));
        const slugs = (ce?.environments || ce || []).map?.((e) => e.slug) || [];
        slugs.includes("staging") ? pass("hosting.staging", "custom environment staging exists") : fail("hosting.staging", "no staging custom environment", "hosting-link step: create custom environment staging");
      }
      const ev = jsonOf(sh("vercel", ["api", `/v10/projects/${hostingProject}/env`, "--raw", ...sc], { timeout: 60000 }));
      if (ev?.envs) {
        const t = (k) => ev.envs.filter((e) => e.key === k);
        const DATA = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "REDIS_URL"];
        for (const k of DATA) {
          for (const e of t(k)) {
            const tg = [].concat(e.target || []);
            if (tg.includes("development")) fail(`hosting.env.${k}`, `${k} is exposed to Development (reaches laptops via env pull)`, `vercel env rm ${k} development --scope ${scope}`);
            if (tg.includes("production") && tg.includes("preview")) warn(`hosting.env.${k}`, `one ${k} entry targets both Production and Preview: the same value reaches previews unless the integration overrides it per branch`, "check data-provision's isolation step for this provider");
          }
        }
        if (usesDb) {
          const tg = new Set(t("DATABASE_URL").flatMap((e) => [].concat(e.target || [])));
          tg.has("production") ? pass("hosting.env.db_production", "DATABASE_URL set for production") : fail("hosting.env.db_production", "DATABASE_URL missing in production", "data-provision");
        }
        if (usesCache && get(P, "cache.nonprod") === "shared") t("CACHE_PREFIX").length ? pass("hosting.env.cache_prefix", "CACHE_PREFIX set") : fail("hosting.env.cache_prefix", "no CACHE_PREFIX: previews share keys with each other", "data-provision step C2");
      } else warn("hosting.env", "could not list environment variable names");
    }
  }
}

// ---------------- data ----------------
if (want("data")) {
  const dbName = rec.database?.name || fill(get(P, "naming.database", "{name}"), vars);
  const cacheName = rec.cache?.production || fill(get(P, "naming.cache", "{name}"), vars);
  if (usesDb && get(P, "database.provider") === "neon" && get(P, "database.provisioning") === "marketplace" && hostProv === "vercel" && has("vercel")) {
    const st = jsonOf(sh("vercel", ["api", "/v1/storage/stores", "--raw", ...(scope ? ["--scope", scope] : [])], { timeout: 60000 }));
    const s = (st?.stores || []).find((x) => x.name === dbName);
    s ? pass("data.database", `Neon store ${dbName} exists (${(s.projectsMetadata || []).length} project connection(s))`) : fail("data.database", `no Neon store named ${dbName}`, "data-provision step D1");
    if (get(P, "database.preview") === "branch-per-preview") manual("data.preview_branching", `not visible through the API: Vercel > Storage > ${dbName} > Projects > ${hostingProject} > Edit connection: Preview branch per deployment ON, Development OFF. Evidence: Neon > Branches lists preview/<branch>.`);
    if (get(P, "database.protect_production")) manual("data.protected_branch", `Neon > Branches > ${get(P, "database.production_branch", "main")} shows "Protected" (or GET .../branches/<id> returns protected: true)`);
  } else if (usesDb) manual("data.database", `follow data-provision's references/${get(P, "database.provider")}.md verify list`);
  if (usesCache && get(P, "cache.provider") === "upstash" && get(P, "cache.provisioning") === "direct" && has("upstash")) {
    const r = sh("upstash", ["redis", "list"], { timeout: 60000 });
    const names = (() => { try { return JSON.parse(r.out).map((d) => d.database_name); } catch { return null; } })(); // names only; the raw list holds passwords
    if (!names) warn("data.cache", "could not list Upstash databases (logged in?)");
    else {
      names.includes(cacheName) ? pass("data.cache", `Upstash ${cacheName} exists`) : fail("data.cache", `no Upstash database ${cacheName}`, "data-provision step C1");
      if (get(P, "cache.nonprod") === "shared") names.includes(get(P, "cache.nonprod_resource")) ? pass("data.cache_nonprod", `shared ${get(P, "cache.nonprod_resource")} exists`) : fail("data.cache_nonprod", `shared ${get(P, "cache.nonprod_resource")} missing`, "create it once (data-provision references/upstash.md)");
    }
  }
}

// ---------------- output ----------------
const count = (s) => results.filter((r) => r.status === s).length;
if (json) console.log(JSON.stringify({ repo, name, tier, profile: found.path, local_only: localOnly, results }, null, 2));
else {
  console.log(`doctor: ${name} (tier ${tier || "?"}) at ${repo}${localOnly ? "   [local checks only]" : ""}`);
  for (const r of results) {
    console.log(`${r.status.padEnd(6)} ${r.id.padEnd(26)} ${r.msg}`);
    if (r.fix && r.status !== "PASS") console.log(`${" ".repeat(7)}${"fix:".padEnd(27)}${r.fix}`);
  }
  console.log(`\n${count("PASS")} pass, ${count("FAIL")} fail, ${count("WARN")} warn, ${count("MANUAL")} manual, ${count("SKIP")} skip`);
}
process.exit(count("FAIL") ? 1 : 0);
