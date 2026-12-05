#!/usr/bin/env node
// sync-templates.mjs: compare a repo with the profile's templates and, with
// --write, copy them in. Dry run by default.
//
// Usage: node sync-templates.mjs <repo> [--write] [--profile <file>] [--source <dir>]
//                                [--only <dest,dest>] [--json] [--quiet]
//   managed files: kept identical to the template; --write overwrites them
//   starter files: copied once when missing; afterwards they belong to the repo
//   --source companions resolves files from installed dxbh skills' assets
//   formatter: when the repo uses Prettier, managed files are kept in .prettierignore
//   so a pre-commit format hook cannot make them drift; --quiet prints drift only
// Exit: 0 in sync (or written), 1 drift found in dry run, 2 usage/profile error.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { findProfile, loadProfile, expandHome, get } from "./profile-lib.mjs";

const argv = process.argv.slice(2);
if (!argv.length || argv.includes("-h") || argv.includes("--help")) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 13).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(argv.length ? 0 : 2);
}
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const write = argv.includes("--write");
const json = argv.includes("--json");
const quiet = argv.includes("--quiet");
const repo = path.resolve(expandHome(argv.find((a, i) => !a.startsWith("--") && !["--profile", "--source", "--only"].includes(argv[i - 1]))));
if (!fs.existsSync(repo)) { console.error(`sync-templates: ${repo} not found`); process.exit(2); }
const found = findProfile(opt("--profile"));
if (!found) { console.error("sync-templates: no profile (pass --profile or set NEW_PROJECT_PROFILE)"); process.exit(2); }
const P = loadProfile(found.path);
const only = opt("--only")?.split(",");
const files = (get(P, "templates.files", []) || []).filter((f) => !only || only.includes(f.dest));
const source = opt("--source") || get(P, "templates.source", "companions");

// Where each template comes from when source = companions (installed dxbh skills).
const COMPANION = {
  "verify.yml": "quality-gates/assets/verify-github.yml",
  "verify-gitlab.yml": "quality-gates/assets/verify-gitlab.yml",
  "lefthook.yml": "quality-gates/assets/lefthook.yml",
  ".pre-commit-config.yaml": "quality-gates/assets/pre-commit-config.yaml",
  "renovate.json": "quality-gates/assets/renovate.json",
  "mise.toml": "project-bootstrap/assets/mise.toml",
  "justfile": "project-bootstrap/assets/justfile",
  "Makefile": "project-bootstrap/assets/Makefile",
  "compose.dev.yaml": "project-bootstrap/assets/compose.dev.yaml",
  ".env.example": "project-bootstrap/assets/env.example",
  "setup-env.sh": "project-bootstrap/assets/setup-env.sh",
  "ensure-db.sh": "project-bootstrap/scripts/ensure-db.sh",
  "guard-db.ts": "secrets-hygiene/assets/guard-db.ts",
  "guard-db.sh": "secrets-hygiene/assets/guard-db.sh",
  "guard_db.py": "secrets-hygiene/assets/guard_db.py",
  "env.ts": "secrets-hygiene/assets/env.ts",
  "settings.py": "secrets-hygiene/assets/settings.py",
  "migrate-on-deploy.mjs": "release-flow/assets/migrate-on-deploy.mjs",
};
function companionRoots() {
  const roots = [];
  // dxbh-skills installer checkouts: <home>/skill-<name>/skills/<name>
  const home = expandHome(process.env.DXBH_SKILLS_HOME || "~/.local/share/dxbh-skills");
  if (fs.existsSync(home)) {
    for (const d of fs.readdirSync(home)) {
      if (d.startsWith("skill-")) roots.push(path.join(home, d, "skills"));
    }
  }
  for (const d of [".agents/skills", ".claude/skills", ".codex/skills", ".cursor/skills"]) roots.push(path.join(os.homedir(), d));
  return roots;
}
function resolveSrc(src) {
  if (source !== "companions") return path.join(expandHome(source), src);
  const rel = COMPANION[src];
  if (!rel) return null;
  for (const r of companionRoots()) {
    const p = path.join(r, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const ENV_VALIDATION = ["src/env.ts", "src/env.mjs", "src/env.js", "src/lib/env.ts", "lib/env.ts", "env.mjs", "env.ts", "src/env/index.ts", "app/env.ts"];
const results = [];
let drift = false;
for (const f of files) {
  const mode = f.mode || "managed";
  const src = resolveSrc(f.src);
  const dest = path.join(repo, f.dest);
  const r = { dest: f.dest, src: f.src, mode, status: "" };
  if (!src || !fs.existsSync(src)) { r.status = "source-missing"; results.push(r); continue; }
  const want = fs.readFileSync(src);
  const have = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  if (mode === "starter") {
    if (have) r.status = "starter-present";
    else if (/env\.(ts|mjs|js)$/.test(f.dest) && ENV_VALIDATION.some((e) => fs.existsSync(path.join(repo, e)))) r.status = "skipped (repo already has env validation)";
    else if (f.dest.startsWith("src/") && !fs.existsSync(path.join(repo, "src"))) r.status = "skipped (no src/ folder; place it where the app keeps config)";
    else { r.status = "missing"; drift = true; if (write) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, want); r.status = "created"; } }
  } else if (!have) {
    r.status = "missing"; drift = true;
    if (write) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, want); r.status = "created"; }
  } else if (Buffer.compare(have, want) === 0) r.status = "same";
  else {
    r.status = "differs"; drift = true;
    if (!quiet && !json && !write) r.diff = diff(dest, src);
    if (write) { fs.writeFileSync(dest, want); r.status = "updated"; }
  }
  if (write && /\.(sh|mjs)$/.test(f.dest) && fs.existsSync(dest) && (fs.statSync(src).mode & 0o111)) fs.chmodSync(dest, 0o755);
  results.push(r);
}

// A pre-commit formatter rewrites managed files (for example Prettier collapsing
// JSON arrays), which shows up as drift after the first commit. Keep them out of it.
const IGNORE_MARK = "# managed templates (conventions-sync): keep identical to the template";
function usesPrettier() {
  if ([".prettierrc", ".prettierrc.json", ".prettierrc.js", ".prettierrc.mjs", "prettier.config.js", "prettier.config.mjs", ".prettierignore"].some((f) => fs.existsSync(path.join(repo, f)))) return true;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
    if ({ ...pkg.dependencies, ...pkg.devDependencies }.prettier || pkg.prettier) return true;
  } catch { /* no package.json */ }
  return ["lefthook.yml", ".pre-commit-config.yaml"].some((f) => { try { return /prettier/.test(fs.readFileSync(path.join(repo, f), "utf8")); } catch { return false; } });
}
const managed = results.filter((r) => r.mode === "managed" && !["source-missing"].includes(r.status)).map((r) => r.dest);
if (managed.length && usesPrettier()) {
  const file = path.join(repo, ".prettierignore");
  const have = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()) : [];
  const missing = managed.filter((d) => !have.includes(d) && !have.includes("/" + d));
  const r = { dest: ".prettierignore", src: "(managed file list)", mode: "managed", status: missing.length ? "missing entries" : "same" };
  if (missing.length) {
    drift = true;
    r.missing = missing;
    if (write) {
      const prefix = have.length && have[have.length - 1] !== "" ? "\n" : "";
      const block = (have.includes(IGNORE_MARK) ? "" : `${IGNORE_MARK}\n`) + missing.join("\n") + "\n";
      fs.appendFileSync(file, prefix + block);
      r.status = "updated";
    }
  }
  results.push(r);
}

function diff(a, b) {
  const d = spawnSync("diff", ["-u", "--label", `repo/${path.relative(repo, a)}`, "--label", "template", a, b], { encoding: "utf8" });
  if (d.error) return "(diff unavailable)";
  const lines = d.stdout.split("\n");
  return lines.length > 80 ? lines.slice(0, 80).join("\n") + `\n... (${lines.length - 80} more lines)` : d.stdout;
}

const missingSrc = results.filter((r) => r.status === "source-missing");
if (json) console.log(JSON.stringify({ repo, profile: found.path, source, write, results }, null, 2));
else {
  if (!quiet) console.log(`templates: ${source}${source === "companions" ? " (installed dxbh skills)" : ""}  ->  ${repo}${write ? "" : "   (dry run)"}`);
  for (const r of results) {
    if (quiet && !["differs", "missing", "missing entries", "source-missing", "created", "updated"].includes(r.status)) continue;
    console.log(`${r.status.padEnd(16)} ${r.mode.padEnd(8)} ${r.dest}  <- ${r.src}${r.missing ? `  (add: ${r.missing.join(", ")})` : ""}`);
    if (r.diff) console.log(r.diff.replace(/^/gm, "    "));
  }
  if (missingSrc.length) console.log(`\n${missingSrc.length} template(s) not found at the source; check templates.source in the profile${source === "companions" ? " or install project-bootstrap, quality-gates, secrets-hygiene and release-flow" : ""}.`);
  if (!write && drift) console.log("\nDrift found. Review the diffs, then re-run with --write (managed files are overwritten; starters only created).");
  if (!write && !drift && !quiet) console.log("\nIn sync.");
}
process.exit(write ? (missingSrc.length ? 1 : 0) : drift || missingSrc.length ? 1 : 0);
