#!/usr/bin/env bash
# Shared helpers for the fixture tests. Sourced, not run.
# shellcheck disable=SC2034
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
FAILS=0
ok()   { echo "ok   $1"; }
bad()  { echo "FAIL $1"; FAILS=$((FAILS + 1)); }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
check_not() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then bad "$name"; else ok "$name"; fi; }
finish() { [[ $FAILS -eq 0 ]] || { echo "$FAILS failure(s)"; exit 1; }; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# A profile that points every path into the temp dir.
make_profile() { # <file> <code_root> <templates_dir>
  sed -e "s#code_root: ~/code#code_root: $2#" \
      -e "s#source: companions#source: $3#" \
      -e "s#file: ~/code/registry.yaml#file: $2/registry.yaml#" \
      "$ROOT/tests/fixtures/profile.example.yaml" > "$1"
}
