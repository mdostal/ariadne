#!/usr/bin/env bash
# Fetch the pinned dostal-tools-internal checkout that `ariadne judge` uses (configs/dostal-tools.json).
#
#   scripts/env.sh scripts/dostal-tools.sh          clone or update <ARIADNE_HOME>/deps/dostal-tools-internal/<ref>
#   scripts/dostal-tools.sh --print                 print the directory `ariadne judge` will look in
#
# The repo is private: this needs git access to it (gh auth or a credential helper). Nothing from it is
# copied into Ariadne; `ariadne judge` imports the motion package and runs the compliance check from this
# checkout, and records the ref it used. To use another checkout, set ARIADNE_DOSTAL_TOOLS_DIR instead.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pin="$here/configs/dostal-tools.json"
read_key() { node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]))" "$pin" "$1"; }
repo="$(read_key repo)"
ref="$(read_key ref)"
[[ "$ref" =~ ^[0-9a-f]{40}$ ]] || { echo "configs/dostal-tools.json: ref must be a full commit SHA" >&2; exit 2; }
home="${ARIADNE_HOME:-$HOME/.ariadne}"
dir="$home/deps/dostal-tools-internal/$ref"
if [[ "${1:-}" == "--print" ]]; then echo "$dir"; exit 0; fi
if [[ ! -d "$dir/.git" ]]; then
  mkdir -p "$(dirname "$dir")"
  git clone --quiet --no-checkout --filter=blob:none "$repo" "$dir"
fi
git -C "$dir" fetch --quiet origin "$ref" 2>/dev/null || git -C "$dir" fetch --quiet origin
git -C "$dir" -c advice.detachedHead=false checkout --quiet --detach "$ref"
test "$(git -C "$dir" rev-parse HEAD)" = "$ref"
echo "dostal-tools-internal at $ref in $dir"
