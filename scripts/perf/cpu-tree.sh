#!/usr/bin/env bash
# cpu-tree.sh <out> <cmd...>: runs cmd, samples the CPU seconds of its whole process tree every 1 s
# (max seen per pid, utime+stime from /proc), and writes wall, total CPU seconds and mean cores used.
out="$1"; shift
"$@" & root=$!
declare -A best
t0=$(date +%s%N); tick=$(getconf CLK_TCK)
desc() { local p=$1; echo $p; for c in $(cat /proc/$p/task/*/children 2>/dev/null); do desc $c; done; }
while kill -0 $root 2>/dev/null; do
  for p in $(desc $root); do
    s=$(awk '{print $14+$15}' /proc/$p/stat 2>/dev/null) || continue
    [ -n "$s" ] && [ "${best[$p]:-0}" -lt "$s" ] && best[$p]=$s
  done
  sleep 1
done
wait $root; rc=$?
t1=$(date +%s%N); tot=0; for p in "${!best[@]}"; do tot=$((tot+best[$p])); done
wall=$(( (t1-t0)/1000000 )); cpu_ms=$(( tot*1000/tick ))
echo "rc=$rc wall_ms=$wall cpu_ms=$cpu_ms procs=${#best[@]} mean_cores=$(awk -v c=$cpu_ms -v w=$wall 'BEGIN{printf "%.3f", c/w}') load=$(cut -d' ' -f1-3 /proc/loadavg)" | tee "$out"
