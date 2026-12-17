#!/bin/sh
# Pre-push hook for the SimMan repository (security plan audit, findings MOD-7 and MOD-8).
#
# SimMan is public and its release workflow publishes to npm when a `v*` tag is pushed; that cannot be
# undone. This hook refuses, before anything is sent:
#   - every ref under refs/tags/ (as the source or as the destination of a push, deletions included);
#   - every push to refs/heads/main;
#   - every destination that is not a branch (only refs/heads/<name> is let through);
#   - the deletion of any branch;
#   - on refs/heads/integration/*, anything but a new branch or a fast-forward: the remote SHA must be
#     an ancestor of the pushed SHA (so --force, --force-with-lease and +<src>:<dst> are refused), and
#     a remote SHA that is not in the local repository is refused too (fetch first);
#   - every ref whose content or destination name fails the public-content check: for each ref it
#     runs scripts/ui-quality/simman-public-check.ts on <remote SHA>..<pushed SHA> (for a new branch,
#     <merge-base with <remote>/main>..<pushed SHA>) and on the destination ref name. When the check
#     cannot run, the push is refused (fail closed).
#
# The source lives here, in the private repository, and is never committed to SimMan. It is installed
# as `pre-push` in the hooks folder of the SimMan repository's common git directory, so it applies to
# the main checkout and to every worktree:
#
#   scripts/ui-quality/simman-pre-push.sh --install <repository or worktree>
#   scripts/ui-quality/simman-pre-push.sh --check   <repository or worktree>
#
# --install writes this file with PUBLIC_CHECK_ROOT set to the checkout it is installed from (the
# check runs from there, through that checkout's scripts/env.sh). A copy whose PUBLIC_CHECK_ROOT is
# empty refuses every push. --check holds only when the installed hook is exactly what --install
# would write now, is executable, and core.hooksPath does not point git somewhere else. Run it before
# every push. `git push --no-verify` skips every hook, so it is never used for SimMan; pushes name
# their refspec in full (HEAD:refs/heads/<branch>).
#
# As a hook, git runs it as `pre-push <remote name> <remote url>` and writes one line per ref to stdin:
#   <local ref> <local sha> <remote ref> <remote sha>
# Test: test/ui-quality-simman-public.test.ts.

# Set by --install; empty in the source.
PUBLIC_CHECK_ROOT=''

set -u

hook_dir_of() {
  # Prints the hooks folder git uses for the repository at $1, or fails when hooks are redirected.
  _common="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || {
    echo "simman-pre-push: $1 is not a git repository" >&2
    return 1
  }
  _redirect="$(git -C "$1" config --get core.hooksPath 2>/dev/null || true)"
  if [ -n "$_redirect" ]; then
    echo "simman-pre-push: core.hooksPath is set ($_redirect), so a hook in $_common/hooks would not run" >&2
    return 1
  fi
  printf '%s\n' "$_common/hooks"
}

case "${1:-}" in
  --install | --check)
    mode="$1"
    repo="${2:-}"
    if [ -z "$repo" ]; then
      echo "Usage: simman-pre-push.sh $mode <repository or worktree>" >&2
      exit 2
    fi
    self="$0"
    root="$(cd "$(dirname "$self")/../.." && pwd -P)" || exit 1
    case "$root" in
      *[!A-Za-z0-9/._-]*)
        echo "simman-pre-push: the checkout path $root has characters the hook does not take" >&2
        exit 1
        ;;
    esac
    if [ ! -f "$root/scripts/ui-quality/simman-public-check.ts" ] || [ ! -x "$root/scripts/env.sh" ]; then
      echo "simman-pre-push: $root has no scripts/ui-quality/simman-public-check.ts or scripts/env.sh" >&2
      exit 1
    fi
    hooks="$(hook_dir_of "$repo")" || exit 1
    target="$hooks/pre-push"
    # What --install writes: this file, with the checkout it was installed from.
    rendered() { sed "s|^PUBLIC_CHECK_ROOT=''\$|PUBLIC_CHECK_ROOT='$root'|" "$self"; }
    if [ "$(rendered | grep -c "^PUBLIC_CHECK_ROOT='$root'\$")" != 1 ]; then
      echo "simman-pre-push: $self has no empty PUBLIC_CHECK_ROOT line to fill in" >&2
      exit 1
    fi
    if [ "$mode" = "--install" ]; then
      if [ -e "$target" ] && ! rendered | cmp -s - "$target"; then
        echo "simman-pre-push: $target exists and differs; remove it by hand if it is an older copy of this hook" >&2
        exit 1
      fi
      mkdir -p "$hooks" && rendered > "$target" && chmod 755 "$target" || {
        echo "simman-pre-push: could not install $target" >&2
        exit 1
      }
    fi
    if [ ! -f "$target" ]; then
      echo "simman-pre-push: $target is missing" >&2
      exit 1
    fi
    # --check from any checkout: the installed hook may name another (stable) install root. It holds
    # when the hook is this file rendered with that root, and that root's two scripts are byte-identical
    # to this checkout's, so a lane can confirm the guard without reinstalling it (review of
    # simman-pr1-provider-fix: only the installing checkout could check it before).
    installed_root="$(sed -n "s|^PUBLIC_CHECK_ROOT='\(.*\)'\$|\1|p" "$target" | head -n 1)"
    case "$installed_root" in
      '' | *[!A-Za-z0-9/._-]*)
        echo "simman-pre-push: $target names no usable install root" >&2
        exit 1
        ;;
    esac
    if ! sed "s|^PUBLIC_CHECK_ROOT=''\$|PUBLIC_CHECK_ROOT='$installed_root'|" "$self" | cmp -s - "$target"; then
      echo "simman-pre-push: $target is not this hook" >&2
      exit 1
    fi
    for f in scripts/ui-quality/simman-pre-push.sh scripts/ui-quality/simman-public-check.ts; do
      if ! cmp -s "$root/$f" "$installed_root/$f"; then
        echo "simman-pre-push: $installed_root/$f differs from $root/$f; the installed guard is not this one" >&2
        exit 1
      fi
    done
    if [ ! -x "$target" ]; then
      echo "simman-pre-push: $target is not executable" >&2
      exit 1
    fi
    echo "simman-pre-push: installed at $target"
    exit 0
    ;;
esac

remote_name="${1:-}"

# True when $1 is an all-zero object name (a deletion, or a branch the remote does not have).
is_zero() {
  case "$1" in
    "" | *[!0]*) return 1 ;;
    *) return 0 ;;
  esac
}

# Runs the public-content check from the checkout the hook was installed from. Its stdin is not the
# list of refs git writes to this hook.
public_check() {
  "$PUBLIC_CHECK_ROOT/scripts/env.sh" node "$PUBLIC_CHECK_ROOT/scripts/ui-quality/simman-public-check.ts" "$@" </dev/null
}

# The public-content check for one ref: the pushed range and the destination name. Fails closed.
check_ref() {
  _local_sha="$1"
  _remote_ref="$2"
  _remote_sha="$3"
  if [ -z "$PUBLIC_CHECK_ROOT" ]; then
    echo "simman-pre-push: refused: this copy of the hook has no PUBLIC_CHECK_ROOT; install it with --install" >&2
    return 1
  fi
  if is_zero "$_remote_sha"; then
    if ! _base="$(git merge-base "refs/remotes/$remote_name/main" "$_local_sha" 2>/dev/null)"; then
      echo "simman-pre-push: refused: no merge-base of refs/remotes/$remote_name/main and $_local_sha, so the outgoing range is unknown" >&2
      return 1
    fi
  else
    _base="$_remote_sha"
  fi
  if ! _count="$(git rev-list --count "$_base..$_local_sha" 2>/dev/null)"; then
    echo "simman-pre-push: refused: cannot list $_base..$_local_sha" >&2
    return 1
  fi
  if [ "$_count" -gt 0 ]; then
    public_check --repo "$(pwd -P)" --range "$_base..$_local_sha" --ref "$_remote_ref"
  else
    public_check --ref "$_remote_ref"
  fi
  _rc=$?
  if [ "$_rc" -ne 0 ]; then
    if [ "$_rc" -eq 1 ]; then
      echo "simman-pre-push: refused: the public check found a forbidden string or file for $_remote_ref" >&2
    else
      echo "simman-pre-push: refused: the public check could not run for $_remote_ref (exit $_rc)" >&2
    fi
    return 1
  fi
  return 0
}

refused=0
while read -r local_ref local_sha remote_ref remote_sha; do
  [ -n "${remote_ref:-}" ] || continue
  this=0
  case "$local_ref" in
    refs/tags/*)
      echo "simman-pre-push: refused: $local_ref is a tag; no tag is pushed to this repository" >&2
      this=1
      ;;
  esac
  case "$remote_ref" in
    refs/tags/*)
      echo "simman-pre-push: refused: $remote_ref is a tag ref; a pushed v* tag publishes to npm" >&2
      this=1
      ;;
    refs/heads/main)
      echo "simman-pre-push: refused: a push to refs/heads/main" >&2
      this=1
      ;;
    refs/heads/?*) ;;
    *)
      echo "simman-pre-push: refused: $remote_ref is not a branch; push HEAD:refs/heads/<branch>" >&2
      this=1
      ;;
  esac
  if is_zero "$local_sha"; then
    echo "simman-pre-push: refused: deleting $remote_ref; no branch is deleted from this repository" >&2
    this=1
  fi
  case "$remote_ref" in
    refs/heads/integration/*)
      if [ "$this" -eq 0 ] && ! is_zero "$remote_sha"; then
        if ! git cat-file -e "$remote_sha^{commit}" 2>/dev/null; then
          echo "simman-pre-push: refused: $remote_ref is at $remote_sha, which is not in this repository; fetch it first (integration branches are append-only)" >&2
          this=1
        elif ! git merge-base --is-ancestor "$remote_sha" "$local_sha" 2>/dev/null; then
          echo "simman-pre-push: refused: $remote_ref is append-only and $local_sha does not contain $remote_sha (a force-push or a rewrite)" >&2
          this=1
        fi
      fi
      ;;
  esac
  if [ "$this" -eq 0 ] && ! check_ref "$local_sha" "$remote_ref" "$remote_sha"; then
    this=1
  fi
  [ "$this" -eq 0 ] || refused=1
done

if [ "$refused" -ne 0 ]; then
  echo "simman-pre-push: nothing was sent" >&2
  exit 1
fi
exit 0
