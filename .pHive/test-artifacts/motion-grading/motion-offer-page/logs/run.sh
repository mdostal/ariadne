#!/usr/bin/env bash
# run.sh <name> <cmd...>: runs in the worktree via env.sh, logs to <name>.log, records exit/duration
name="$1"; shift
L=/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test
cd /pantheon/code/worktrees/ariadne/motion-offer-page || exit 99
export TMPDIR=/pantheon/scratch/tmp ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/offer-page
mkdir -p "$ARIADNE_SANDBOX_HOME"
s=$(date +%s.%N); start=$(date -Is)
scripts/env.sh "$@" > "$L/$name.log" 2>&1
rc=$?
e=$(date +%s.%N)
echo "$name rc=$rc start=$start end=$(date -Is) dur_s=$(awk "BEGIN{printf \"%.1f\", $e - $s}")" | tee -a "$L/summary.txt"
exit $rc
