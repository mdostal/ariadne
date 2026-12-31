#!/usr/bin/env bash
# Build <M>/<name>/repo: real copies of src/ and test/ (fixtures included), symlinks for the rest of the worktree.
# $2 = old: test/motion-offer.test.ts as committed at the implementation head (c5d4286); new: the worktree's file.
set -euo pipefail
W=/pantheon/code/worktrees/ariadne/motion-options-offer; M=/pantheon/scratch/ariadne/motion-intake-1228/options-offer/mut
R="$M/$1/repo"; rm -rf "$M/$1"; mkdir -p "$R"
cp -r "$W/src" "$R/src"; cp -r "$W/test" "$R/test"
if [ "${2:-new}" = old ]; then git -C "$W" show c5d4286:test/motion-offer.test.ts > "$R/test/motion-offer.test.ts"; fi
for x in bin ui scripts configs docs node_modules package.json tsconfig.json THIRD_PARTY_NOTICES.md CHANGELOG.md; do ln -s "$W/$x" "$R/$x"; done
echo "$R"
