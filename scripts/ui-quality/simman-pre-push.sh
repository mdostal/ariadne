#!/bin/sh
# Pre-push hook for the SimMan repository (security plan audit, finding MOD-7).
#
# SimMan is public and its release workflow publishes to npm when a `v*` tag is pushed; that cannot be
# undone. This hook refuses, before anything is sent:
#   - every ref under refs/tags/ (as the source or as the destination of a push, deletions included);
#   - every push to refs/heads/main;
#   - every destination that is not a branch (only refs/heads/<name> is let through).
#
# The source lives here, in the private repository, and is never committed to SimMan. It is installed
# as `pre-push` in the hooks folder of the SimMan repository's common git directory, so it applies to
# the main checkout and to every worktree:
#
#   scripts/ui-quality/simman-pre-push.sh --install <repository or worktree>
#   scripts/ui-quality/simman-pre-push.sh --check   <repository or worktree>
#
# --check holds only when the installed hook is this file, is executable, and core.hooksPath does not
# point git somewhere else. Run it before every push. `git push --no-verify` skips every hook, so it is
# never used for SimMan; pushes name their refspec in full (HEAD:refs/heads/<branch>).
#
# As a hook, git runs it as `pre-push <remote name> <remote url>` and writes one line per ref to stdin:
#   <local ref> <local sha> <remote ref> <remote sha>
# Test: test/ui-quality-simman-public.test.ts.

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
    hooks="$(hook_dir_of "$repo")" || exit 1
    target="$hooks/pre-push"
    if [ "$mode" = "--install" ]; then
      if [ -e "$target" ] && ! cmp -s "$self" "$target"; then
        echo "simman-pre-push: $target exists and differs; remove it by hand if it is an older copy of this hook" >&2
        exit 1
      fi
      mkdir -p "$hooks" && cp "$self" "$target" && chmod 755 "$target" || {
        echo "simman-pre-push: could not install $target" >&2
        exit 1
      }
    fi
    if [ ! -f "$target" ] || ! cmp -s "$self" "$target"; then
      echo "simman-pre-push: $target is missing or is not this hook" >&2
      exit 1
    fi
    if [ ! -x "$target" ]; then
      echo "simman-pre-push: $target is not executable" >&2
      exit 1
    fi
    echo "simman-pre-push: installed at $target"
    exit 0
    ;;
esac

refused=0
while read -r local_ref local_sha remote_ref remote_sha; do
  [ -n "${remote_ref:-}" ] || continue
  case "$local_ref" in
    refs/tags/*)
      echo "simman-pre-push: refused: $local_ref is a tag; no tag is pushed to this repository" >&2
      refused=1
      ;;
  esac
  case "$remote_ref" in
    refs/tags/*)
      echo "simman-pre-push: refused: $remote_ref is a tag ref; a pushed v* tag publishes to npm" >&2
      refused=1
      ;;
    refs/heads/main)
      echo "simman-pre-push: refused: a push to refs/heads/main" >&2
      refused=1
      ;;
    refs/heads/?*) ;;
    *)
      echo "simman-pre-push: refused: $remote_ref is not a branch; push HEAD:refs/heads/<branch>" >&2
      refused=1
      ;;
  esac
done

if [ "$refused" -ne 0 ]; then
  echo "simman-pre-push: nothing was sent" >&2
  exit 1
fi
exit 0
