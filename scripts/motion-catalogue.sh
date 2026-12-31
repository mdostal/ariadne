#!/usr/bin/env bash
# Fetch the pinned public motion catalogue (configs/motion-catalogue.json, D24) from dostal-tools.
#
#   scripts/env.sh scripts/motion-catalogue.sh      fetch <ARIADNE_HOME>/deps/motion-catalogue/<commit> once
#   scripts/env.sh scripts/motion-catalogue.sh --print   print that directory and exit
#
# ARIADNE_HOME must be set to an absolute path (scripts/env.sh sets it); there is no fallback. The repo is public
# (MIT): no credentials are needed or asked for (GIT_TERMINAL_PROMPT=0, no credential helper). The checkout holds,
# from a shallow fetch of the pinned commit: the folder of the pin's `catalogue` file (motion-kit/catalogue/dist/,
# the built catalogue and its demos, for the offer), the pin's `budget` file and LICENSE.
#
# The pinned files must be regular files in the commit (`100644 blob` in git ls-tree, never a symlink) and in the
# checkout (same blob hash), and the checkout must be clean. That file check runs on a fresh fetch and on a folder
# that is already there: a folder from an earlier layout of this script, or one changed since, is checked out again
# from its own objects (no network), and refused if it still fails. HEAD must be the pin. When the remote answers,
# the tag must peel (^{}) to the pinned commit; when it does not answer, the script warns and relies on the HEAD
# check. The tests read the vendored copy in test/fixtures/motion-catalogue/ and compare it with this directory
# when it is there. To bump the pin, change `tag` and `commit`, run this script, and copy the two files into the
# fixtures (docs/reference.md).
#
# The pin is checked before anything is fetched (exit 2): `repo` must be an https:// or file:// URL (git may use
# only those two transports here: GIT_ALLOW_PROTOCOL), `tag` must be a valid tag name (git check-ref-format), the
# two paths must be relative, without `..` or a `.git` part, and made of letters, digits, `.`, `_`, `-` and `/`.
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
  [[ "/$(printf '%s' "$f" | tr '[:upper:]' '[:lower:]')/" != */.git/* ]] || bad_pin "$key must not have a .git part, not \"$f\""
done
dist="$(dirname "$catalogue")"
[[ "$dist" != "." ]] || bad_pin "catalogue must sit in a folder (its folder is checked out), not \"$catalogue\""
# The sparse patterns: the catalogue's folder (built catalogue and demos), the budget file and LICENSE.
patterns=("/$dist/" "/$budget" /LICENSE)
# Only https (the pin) and file (the offline test) whatever the user's git config allows (protocol.allow).
export GIT_ALLOW_PROTOCOL=https:file
# Never ask for a user name or password: the repo is public, and a prompt would hang an unattended run.
export GIT_TERMINAL_PROMPT=0
nogit_creds=(-c credential.helper=)
[[ "${ARIADNE_HOME:-}" == /* ]] || { echo "ARIADNE_HOME must be set to an absolute path (run through scripts/env.sh), not \"${ARIADNE_HOME:-}\"" >&2; exit 2; }
dir="$ARIADNE_HOME/deps/motion-catalogue/$commit"
if [[ "${1:-}" == "--print" ]]; then echo "$dir"; exit 0; fi

check_head() {
  local head
  [[ -d "$1/.git" ]] || { echo "$1 is not a git checkout; remove it and run again" >&2; exit 1; }
  head="$(git -C "$1" rev-parse --verify --quiet HEAD || true)"
  [[ "$head" == "$commit" ]] || { echo "$1: HEAD is ${head:-missing}, not the pinned commit $commit; remove the folder and run again" >&2; exit 1; }
}
check_tag() {
  local out peeled
  if ! out="$(git "${nogit_creds[@]}" ls-remote --tags -- "$repo" "refs/tags/$tag" "refs/tags/$tag^{}" 2>/dev/null)"; then
    echo "warning: $repo did not answer; tag $tag not checked (HEAD is the pinned commit)" >&2
    return 0
  fi
  peeled="$(awk -v t="refs/tags/$tag^{}" '$2 == t { print $1 }' <<<"$out")"
  [[ -n "$peeled" ]] || peeled="$(awk -v t="refs/tags/$tag" '$2 == t { print $1 }' <<<"$out")"
  [[ -n "$peeled" ]] || { echo "configs/motion-catalogue.json: tag $tag is not on $repo" >&2; exit 1; }
  [[ "$peeled" == "$commit" ]] || { echo "configs/motion-catalogue.json: tag $tag^{} is $peeled on $repo, not the pinned commit $commit" >&2; exit 1; }
}
# The pinned files are regular files in the commit: `100644 blob` (a symlink is 120000), and the catalogue's folder
# is a tree. Not repairable: exit 1.
check_tree() {
  local f line
  for f in "$catalogue" "$budget" LICENSE; do
    line="$(git -C "$1" ls-tree HEAD -- "$f")"
    [[ "$line" =~ ^100644\ blob\ [0-9a-f]{40}$'\t'"$f"$ ]] \
      || { echo "$repo at $commit: $f is not a regular file (git ls-tree: \"${line:-missing}\", expected 100644 blob)" >&2; exit 1; }
  done
  line="$(git -C "$1" ls-tree HEAD -- "$dist")"
  [[ "$line" =~ ^040000\ tree\ [0-9a-f]{40}$'\t'"$dist"$ ]] \
    || { echo "$repo at $commit: $dist is not a folder (git ls-tree: \"${line:-missing}\")" >&2; exit 1; }
}
# The checkout matches the commit: the sparse patterns are this script's, each pinned file is a regular file (not a
# symlink) whose content hashes to its blob, the catalogue's folder is a real folder, and nothing else is changed,
# added or ignored. Returns 1 (with the reason on stderr) when it does not.
checkout_ok() {
  local f want got
  [[ "$(git -C "$1" sparse-checkout list)" == "$(printf '%s\n' "${patterns[@]}")" ]] \
    || { echo "$1: checkout layout is not ${patterns[*]}" >&2; return 1; }
  for f in "$catalogue" "$budget" LICENSE; do
    [[ -f "$1/$f" && ! -L "$1/$f" ]] || { echo "$1: $f is not a regular file" >&2; return 1; }
    want="$(git -C "$1" rev-parse "HEAD:$f")"
    got="$(git -C "$1" hash-object --no-filters -- "$1/$f")"
    [[ "$got" == "$want" ]] || { echo "$1: $f differs from the commit" >&2; return 1; }
  done
  [[ -d "$1/$dist" && ! -L "$1/$dist" ]] || { echo "$1: $dist is not a folder" >&2; return 1; }
  [[ -z "$(git -C "$1" status --porcelain --untracked-files=all --ignored)" ]] || { echo "$1: checkout has changes" >&2; return 1; }
}
check_files() {
  check_tree "$1"
  checkout_ok "$1" || { echo "$1: the checkout does not match $commit" >&2; exit 1; }
}

if [[ -e "$dir" ]]; then
  check_head "$dir"
  check_tree "$dir"
  if ! checkout_ok "$dir"; then
    # An earlier layout, or a folder changed since: check it out again from its own objects (no network).
    git -C "$dir" sparse-checkout set --no-cone -- "${patterns[@]}"
    git -C "$dir" -c advice.detachedHead=false checkout --quiet --force --detach "$commit"
    git -C "$dir" clean -ffdxq
    check_files "$dir"
    echo "motion catalogue $tag at $commit in $dir: checked out again (layout or files did not match the commit)"
  fi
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
git -C "$work" sparse-checkout set --no-cone -- "${patterns[@]}"
if ! git -C "$work" "${nogit_creds[@]}" fetch --quiet --depth 1 -- origin "$commit"; then
  echo "could not fetch $commit from $repo (offline, or the remote does not have that commit); nothing was written. Connect and run again." >&2
  exit 1
fi
git -C "$work" -c advice.detachedHead=false checkout --quiet --detach FETCH_HEAD
check_head "$work"
check_files "$work"
check_tag
# rename(2), not mv: mv would move the folder inside a $dir another run has put in place meanwhile. The rename
# fails instead (exit 3), and the trap keeps removing $work until the rename has succeeded.
if node -e "try { require('fs').renameSync(process.argv[1], process.argv[2]) } catch (e) { if (['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(e.code)) process.exit(3); throw e }" "$work" "$dir"; then
  trap - EXIT
  echo "motion catalogue $tag fetched at $commit into $dir"
else
  status=$?
  (( status == 3 )) || exit "$status"
  # Another run finished first: its folder is accepted when its HEAD and files are the pin's (the trap removes this one).
  check_head "$dir"
  check_files "$dir"
  echo "motion catalogue $tag already at $commit in $dir (another run fetched it first; not moved again)"
fi
echo "$dir"
