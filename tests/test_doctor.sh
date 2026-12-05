#!/usr/bin/env bash
# doctor.mjs --local-only on fixture repos.
set -uo pipefail
# shellcheck source=tests/lib.sh
. "$(dirname "$0")/lib.sh"
DOC="$ROOT/skills/project-doctor/scripts/doctor.mjs"
# doctor finds conventions-sync through DXBH_SKILLS_HOME; stage a copy there.
export DXBH_SKILLS_HOME="$TMP/dxbh"
mkdir -p "$DXBH_SKILLS_HOME/skill-conventions-sync/skills/conventions-sync/scripts"
cp "$ROOT/tests/fixtures/sync-templates.mjs" "$ROOT/tests/fixtures/profile-lib.mjs" "$DXBH_SKILLS_HOME/skill-conventions-sync/skills/conventions-sync/scripts/"
mkdir -p "$TMP/tpl" "$TMP/code/products/good-app"
for f in verify.yml lefthook.yml guard-db.ts renovate.json env.ts .env.example; do echo "template $f" > "$TMP/tpl/$f"; done
printf '[tools]\nnode = "24"\n[tasks.setup]\nrun = "x"\n[tasks.dev]\nrun = "x"\n[tasks.check]\nrun = "x"\n' > "$TMP/tpl/mise.toml"
make_profile "$TMP/profile.yaml" "$TMP/code" "$TMP/tpl"
printf 'projects:\n  - name: good-app\n' > "$TMP/code/registry.yaml"
R="$TMP/code/products/good-app"
git -C "$R" init -q -b main
node "$ROOT/tests/fixtures/sync-templates.mjs" "$R" --profile "$TMP/profile.yaml" --write >/dev/null
printf '# good-app\n\n## Development\n' > "$R/README.md"
printf 'root = true\n' > "$R/.editorconfig"
printf '.env*.local\n.vercel\nnode_modules\n' > "$R/.gitignore"
printf '{"name":"good-app","private":true,"scripts":{"dev":"x","lint":"x","typecheck":"x","test:unit":"x","test:int":"x","test:e2e":"x"}}\n' > "$R/package.json"
: > "$R/pnpm-lock.yaml"
printf 'REDIS_URL=redis://127.0.0.1:6379\n' > "$R/.env.local"
mkdir -p "$R/.git/hooks" && printf '#!/bin/sh\n# lefthook\n' > "$R/.git/hooks/pre-commit"; chmod +x "$R/.git/hooks/pre-commit"
git -C "$R" add -A && git -C "$R" -c user.name=t -c user.email=t@example.com commit -qm init
out="$(node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml" --only layout,git,files,contract,hooks,templates,env,registry)"
code=$?
if [[ $code -eq 0 ]]; then ok "clean fixture passes"; else bad "clean fixture passes"; echo "$out"; fi
if grep -q 'PASS   layout.path' <<<"$out"; then ok "layout detected tier"; else bad "layout detected tier"; fi

printf 'DATABASE_URL=postgres://u:supersecret@ep-x.us-east-1.aws.neon.tech/db\n' > "$R/.env.local"
out="$(node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml" --only env)"
if grep -q 'FAIL   env.remote.DATABASE_URL' <<<"$out"; then ok "hosted DB in .env.local fails"; else bad "hosted DB in .env.local fails"; fi
if grep -q supersecret <<<"$out"; then bad "value not printed"; else ok "value not printed"; fi

printf 'VERCEL_ENV="production"\n' > "$R/.env.local"
check_not "pulled production env fails" node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml" --only env

rm "$R/.git/hooks/pre-commit"
out="$(node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml" --only hooks)"
if grep -q 'FAIL   hooks.installed' <<<"$out"; then ok "missing hooks fail with fix"; else bad "missing hooks fail with fix"; fi

echo drift >> "$R/lefthook.yml"
check_not "template drift fails" node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml" --only templates

mkdir -p "$TMP/code/Wrong Place"
git -C "$TMP/code/Wrong Place" init -q -b main
check_not "wrong folder fails layout" node "$DOC" "$TMP/code/Wrong Place" --local-only --profile "$TMP/profile.yaml" --only layout
out="$(node "$DOC" "$R" --local-only --profile "$TMP/profile.yaml")"
if grep -qE '^(PASS|FAIL|WARN|SKIP|MANUAL) +(github|hosting|data)' <<<"$out"; then bad "local-only skips remote groups"; else ok "local-only skips remote groups"; fi
finish
