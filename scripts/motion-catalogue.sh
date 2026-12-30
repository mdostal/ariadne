#!/usr/bin/env bash
# Fetch the pinned public motion catalogue (configs/motion-catalogue.json, D24) from dostal-tools.
#
#   scripts/env.sh scripts/motion-catalogue.sh      fetch <ARIADNE_HOME>/deps/motion-catalogue/<commit> once
#   scripts/motion-catalogue.sh --print             print that directory and exit
#
# The repo is public (MIT): no credentials are needed. Only motion-kit/catalogue/, motion-kit/budget.json and
# LICENSE are checked out, from a shallow fetch of the pinned commit. A finished directory is re-checked (HEAD
# must be the pin) and not fetched again. When the remote answers, the tag must peel (^{}) to the pinned commit;
# when it does not answer, the script warns and relies on the HEAD check. The tests read the vendored copy in
# test/fixtures/motion-catalogue/ and compare it with this directory when it is there. To bump the pin, change
# `tag` and `commit`, run this script, and copy the two files into the fixtures (docs/reference.md).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pin="$here/configs/motion-catalogue.json"
read_key() { node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]))" "$pin" "$1"; }
repo="$(read_key repo)"
tag="$(read_key tag)"
commit="$(read_key commit)"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "configs/motion-catalogue.json: commit must be a full 40-hex commit SHA, not \"$commit\"" >&2; exit 2; }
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
  if ! out="$(git ls-remote --tags "$repo" "refs/tags/$tag" "refs/tags/$tag^{}" 2>/dev/null)"; then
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
git -C "$work" remote add origin "$repo"
git -C "$work" sparse-checkout set --no-cone /motion-kit/catalogue/ /motion-kit/budget.json /LICENSE
git -C "$work" fetch --quiet --depth 1 origin "$commit"
git -C "$work" -c advice.detachedHead=false checkout --quiet --detach FETCH_HEAD
check_head "$work"
for f in "$(read_key catalogue)" "$(read_key budget)" LICENSE; do
  [[ -f "$work/$f" ]] || { echo "$repo at $commit has no $f" >&2; exit 1; }
done
check_tag
mv "$work" "$dir"
trap - EXIT
echo "motion catalogue $tag fetched at $commit into $dir"
echo "$dir"
