#!/usr/bin/env bash
# Fetch the pinned public motion catalogue (configs/motion-catalogue.json, D24) from dostal-tools.
#
#   scripts/env.sh scripts/motion-catalogue.sh      fetch <ARIADNE_HOME>/deps/motion-catalogue/<commit> once
#   scripts/motion-catalogue.sh --print             print that directory and exit
#
# The repo is public (MIT): no credentials are needed. Only the pin's `catalogue` and `budget` files and LICENSE
# are checked out, from a shallow fetch of the pinned commit. A finished directory is re-checked (HEAD must be the
# pin) and not fetched again. When the remote answers, the tag must peel (^{}) to the pinned commit;
# when it does not answer, the script warns and relies on the HEAD check. The tests read the vendored copy in
# test/fixtures/motion-catalogue/ and compare it with this directory when it is there. To bump the pin, change
# `tag` and `commit`, run this script, and copy the two files into the fixtures (docs/reference.md).
#
# The pin is checked before anything is fetched (exit 2): `repo` must be an https:// or file:// URL (git may use
# only those two transports here: GIT_ALLOW_PROTOCOL), `tag` must be a valid tag name (git check-ref-format), the
# two paths must be relative, without `..`, and made of letters, digits, `.`, `_`, `-` and `/` only.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pin="$here/configs/motion-catalogue.json"
# A missing or non-string key is refused (exit 2), never read as the text "undefined" or "null".
read_key() {
  node -e "const v=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]];
if (typeof v !== 'string') { console.error('configs/motion-catalogue.json: ' + process.argv[2] + ' must be a string'); process.exit(2); }
process.stdout.write(v)" "$pin" "$1" || exit 2
}
repo="$(read_key repo)"
tag="$(read_key tag)"
commit="$(read_key commit)"
catalogue="$(read_key catalogue)"
budget="$(read_key budget)"
bad_pin() { echo "configs/motion-catalogue.json: $1" >&2; exit 2; }
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || bad_pin "commit must be a full 40-hex commit SHA, not \"$commit\""
[[ "$repo" =~ ^(https|file):// ]] || bad_pin "repo must be an https:// or file:// URL, not \"$repo\""
git check-ref-format "refs/tags/$tag" || bad_pin "tag must be a valid tag name (git check-ref-format), not \"$tag\""
for key in catalogue budget; do
  f="${!key}"
  [[ "$f" =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$ && "$f" != *..* ]] \
    || bad_pin "$key must be a relative path in the repo, without \"..\" (letters, digits, . _ - /), not \"$f\""
done
# Only https (the pin) and file (the offline test) whatever the user's git config allows (protocol.allow).
export GIT_ALLOW_PROTOCOL=https:file
home="${ARIADNE_HOME:-$HOME/.ariadne}"
dir="$home/deps/motion-catalogue/$commit"
if [[ "${1:-}" == "--print" ]]; then echo "$dir"; exit 0; fi

check_head() {
  local head
  [[ -d "$1/.git" ]] || { echo "$1 is not a git checkout; remove it and run again" >&2; exit 1; }
  head="$(git -C "$1" rev-parse --verify --quiet HEAD || true)"
  [[ "$head" == "$commit" ]] || { echo "$1: HEAD is ${head:-missing}, not the pinned commit $commit; remove the folder and run again" >&2; exit 1; }
}
check_tag() {
  local out peeled
  if ! out="$(git ls-remote --tags -- "$repo" "refs/tags/$tag" "refs/tags/$tag^{}" 2>/dev/null)"; then
    echo "warning: $repo did not answer; tag $tag not checked (HEAD is the pinned commit)" >&2
    return 0
  fi
  peeled="$(awk -v t="refs/tags/$tag^{}" '$2 == t { print $1 }' <<<"$out")"
  [[ -n "$peeled" ]] || peeled="$(awk -v t="refs/tags/$tag" '$2 == t { print $1 }' <<<"$out")"
  [[ -n "$peeled" ]] || { echo "configs/motion-catalogue.json: tag $tag is not on $repo" >&2; exit 1; }
  [[ "$peeled" == "$commit" ]] || { echo "configs/motion-catalogue.json: tag $tag^{} is $peeled on $repo, not the pinned commit $commit" >&2; exit 1; }
}

if [[ -e "$dir" ]]; then
  check_head "$dir"
  check_tag
  echo "motion catalogue $tag already at $commit in $dir (not fetched again)"
  echo "$dir"
  exit 0
fi

# Fetch into a sibling folder and move it into place only when it is complete, so a failed fetch leaves nothing.
mkdir -p "$(dirname "$dir")"
work="$(mktemp -d "$(dirname "$dir")/.fetch-XXXXXX")"
trap 'rm -rf "$work"' EXIT
git -C "$work" init --quiet
git -C "$work" remote add -- origin "$repo"
git -C "$work" sparse-checkout set --no-cone -- "/$catalogue" "/$budget" /LICENSE
git -C "$work" fetch --quiet --depth 1 -- origin "$commit"
git -C "$work" -c advice.detachedHead=false checkout --quiet --detach FETCH_HEAD
check_head "$work"
for f in "$catalogue" "$budget" LICENSE; do
  [[ -f "$work/$f" ]] || { echo "$repo at $commit has no $f" >&2; exit 1; }
done
check_tag
# rename(2), not mv: mv would move the folder inside a $dir another run has put in place meanwhile. The rename
# fails instead (exit 3), and the trap keeps removing $work until the rename has succeeded.
if node -e "try { require('fs').renameSync(process.argv[1], process.argv[2]) } catch (e) { if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(e.code)) process.exit(3); throw e }" "$work" "$dir"; then
  trap - EXIT
  echo "motion catalogue $tag fetched at $commit into $dir"
else
  status=$?
  (( status == 3 )) || exit "$status"
  # Another run finished first: its folder is accepted when its HEAD is the pin (the trap removes this one).
  check_head "$dir"
  echo "motion catalogue $tag already at $commit in $dir (another run fetched it first; not moved again)"
fi
echo "$dir"
