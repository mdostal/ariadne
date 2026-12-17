#!/usr/bin/env bash
# time-pages.sh <base-url> <reps> <path>...   one cold + <reps> warm GETs per path; prints ms, bytes, load
base="$1"; reps="$2"; shift 2
for p in "$@"; do
  for i in $(seq 0 "$reps"); do
    r=$(curl -s -o /dev/null -w '%{http_code} %{time_starttransfer} %{time_total} %{size_download}' "$base$p")
    echo "$p run=$i $r load1=$(cut -d' ' -f1 /proc/loadavg)"
  done
done
