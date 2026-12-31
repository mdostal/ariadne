#!/usr/bin/env bash
# usage: run-part.sh <name> <filelist>: pretest once, one node --test per file (header per file), posttest once
set -u
L=/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test
cd /pantheon/code/worktrees/ariadne/motion-offer-page || exit 99
export TMPDIR=/pantheon/scratch/tmp/offer-page-$1 ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/offer-page-$1
mkdir -p "$TMPDIR" "$ARIADNE_SANDBOX_HOME"
{
  echo "head=$(git rev-parse HEAD) start=$(date -Is)"
  scripts/env.sh node scripts/check-test-env.mjs && scripts/env.sh node scripts/check-tmp-spill.mjs start; echo "== PRETEST RC $?"
  fails=0
  while read -r f; do
    echo "== FILE $f $(date +%T)"
    scripts/env.sh node --import tsx --test --test-concurrency=1 "$f"; rc=$?
    echo "== RC $rc $f $(date +%T)"; [ $rc -ne 0 ] && fails=$((fails+1))
  done < "$2"
  scripts/env.sh node scripts/check-sandbox-home.mjs; r1=$?; scripts/env.sh node scripts/check-tmp-spill.mjs check; r2=$?
  echo "== POSTTEST RC sandbox=$r1 spill=$r2"
  echo "end=$(date -Is)"; echo "failed_files=$fails"
} > "$L/$1.txt" 2>&1
