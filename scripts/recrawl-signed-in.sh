#!/usr/bin/env bash
# Signed-in flayr production re-crawl (PANT-1574): for each role and viewport, sign in (re-minted
# when the storageState is over 6 h old, checked again before every chunk), crawl in chunks with
# --session-limit/--resume, measure, and diff against the previous complete run of the same
# role/viewport. Docs: docs/signed-in-crawls.md.
#
#   bash scripts/recrawl-signed-in.sh [--roles "primary second_org no_org"] [--viewports "desktop tablet mobile"]
#                                     [--chunk-sec 900] [--max-chunks 12] [--app-version V]
#
# Needs: FLAYR_TEST_ACCOUNTS (the Portunus profile flayr-test-accounts-profile) and either
# FLAYR_CLERK_SECRET_KEY or gcloud access to ffe-cicd/social-engine-prod-clerk-secret-key.
# Writes: runs/<snapshot>/ (crawl, measures), $ARIADNE_HOME/state/last-<role>-<viewport> (pointer
# to the last complete run), $ARIADNE_HOME/reports/<stamp>/ (diffs + summary.md).
# Exit: 0 all done and nothing notable, 4 something notable in a diff, 1 a role failed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export ARIADNE_HOME="${ARIADNE_HOME:-$ROOT}"
ROLES="primary"
VIEWPORTS="desktop tablet mobile"
CHUNK_SEC=900
MAX_CHUNKS=12
APP_VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --roles) ROLES="$2"; shift 2 ;;
    --viewports) VIEWPORTS="$2"; shift 2 ;;
    --chunk-sec) CHUNK_SEC="$2"; shift 2 ;;
    --max-chunks) MAX_CHUNKS="$2"; shift 2 ;;
    --app-version) APP_VERSION="$2"; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done

declare -A CONFIG=([primary]=configs/flayr-test-user.json [second_org]=configs/flayr-second-org.json [no_org]=configs/flayr-new-user.json)
# Main navigation of the flayr dashboard (apps/dashboard/src/components/sidebar/nav-config.ts, Navigate section).
NAV=('^/home$' '^/chat' '^/studio' '^/publish' '^/schedule' '^/automate' '^/ads' '^/library' '^/insights' '^/brand')

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
REPORT="$ARIADNE_HOME/reports/$STAMP"
mkdir -p "$REPORT" "$ARIADNE_HOME/state"
SUMMARY="$REPORT/summary.md"
echo "# Signed-in flayr re-crawl $STAMP" > "$SUMMARY"
echo >> "$SUMMARY"
status=0
ariadne() { node "$ROOT/bin/ariadne.js" "$@"; }

for role in $ROLES; do
  override="ARIADNE_RECRAWL_CONFIG_${role}"   # e.g. ARIADNE_RECRAWL_CONFIG_primary=configs/x.json (tests)
  cfg="${!override:-${CONFIG[$role]:-}}"
  if [ -z "$cfg" ]; then echo "unknown role $role" >&2; status=1; continue; fi
  for vp in $VIEWPORTS; do
    echo "== $role / $vp"
    run=""
    state=""
    for ((chunk = 1; chunk <= MAX_CHUNKS; chunk++)); do
      # Re-mints only when the storageState is over 6 h old; exit 3 = refused (never retried).
      if ! node --import tsx scripts/signin-flayr.ts "$role" --config "$cfg"; then
        echo "- **$role / $vp**: sign-in failed; skipped" >> "$SUMMARY"; status=1; state=failed; break
      fi
      args=(crawl --config "$cfg" --viewport "$vp" --session-limit "$CHUNK_SEC")
      [ -n "$run" ] && args+=(--resume "$run")
      [ -n "$APP_VERSION" ] && args+=(--app-version "$APP_VERSION")
      out="$(ariadne "${args[@]}" 2>&1 | tee /dev/stderr)" || {
        echo "- **$role / $vp**: crawl stopped: $(grep -m1 -E 'org guard|error' <<<"$out" || echo 'see log')" >> "$SUMMARY"
        status=1; state=failed; break
      }
      line="$(grep -E '^graph: ' <<<"$out" | tail -1)"
      run="$(sed -E 's#^graph: (.*)/graph\.json,.*#\1#' <<<"$line")"
      state="$(sed -E 's#.*\(([a-z-]+)\)$#\1#' <<<"$line")"
      # Interrupted by the session limit: next chunk resumes. Anything else is final.
      if [ "$state" = "interrupted" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit(/session limit/.test(g.snapshot.stopReason||"")?0:1)' "$run/graph.json"; then
        continue
      fi
      break
    done
    [ "$state" = "failed" ] && continue
    if [ "$state" = "interrupted" ]; then
      echo "- **$role / $vp**: still unfinished after $MAX_CHUNKS chunks ($run)" >> "$SUMMARY"; status=1; continue
    fi
    ariadne measure --config "$cfg" "$run" --md "$run/measures.md" >/dev/null
    last_file="$ARIADNE_HOME/state/last-$role-$vp"
    expect=(); for r in "${NAV[@]}"; do expect+=(--expect-route "$r"); done
    [ "$role" = "no_org" ] && expect=()  # onboarding user: the main nav is not expected
    if [ -f "$last_file" ] && [ -d "$(cat "$last_file")" ]; then prev="$(cat "$last_file")"; else prev="$run"; fi
    rc=0
    ariadne diff "$prev" "$run" --out "$REPORT/diff-$role-$vp.md" --json "$REPORT/diff-$role-$vp.json" \
      --title "flayr $role $vp: $(basename "$prev") → $(basename "$run")" "${expect[@]}" --fail-on-notable || rc=$?
    [ "$rc" -eq 4 ] && [ "$status" -eq 0 ] && status=4
    [ "$rc" -ne 0 ] && [ "$rc" -ne 4 ] && status=1
    note="$( [ "$rc" -eq 4 ] && echo 'notable changes' || echo 'no notable changes')"
    echo "- **$role / $vp**: $state, $(node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(`${g.states.length} states, ${g.edges.length} edges`)' "$run/graph.json"); diff: $note (diff-$role-$vp.md)" >> "$SUMMARY"
    echo "$run" > "$last_file"
  done
done
echo "summary: $SUMMARY"
exit "$status"
