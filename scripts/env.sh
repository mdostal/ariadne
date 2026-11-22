#!/usr/bin/env bash
# Host rule (dragon): everything an agent-run Ariadne command writes stays under /pantheon.
#
#   scripts/env.sh <command> [args...]   export the environment, then exec the command
#   . scripts/env.sh                     export the environment into the current shell (bash or zsh)
#
# Run npm install, playwright install, the tests and every crawl through it. Each value below can be
# pre-set by the caller, but only to a path under /pantheon/: anything else is refused and nothing
# runs. The same holds for ARIADNE_LOCK and ARIADNE_RUNS, which have no default. HOME is always replaced by the sandbox HOME (the caller's HOME is always set and always
# outside /pantheon); ARIADNE_REAL_HOME keeps the original for reference.
#
# DBUS_SESSION_BUS_ADDRESS is set to "disabled:" unless the caller set it to unix:path=<a socket
# under /pantheon/>. With no session address, a D-Bus client autolaunches a bus: libdbus and GLib
# run dbus-launch, whose dbus-daemon listens on unix:tmpdir=/tmp and leaves /tmp/dbus-XXXXXXXX
# behind, outside TMPDIR. "disabled:" makes both fail at once without spawning anything (checked
# with dbus-send and gdbus; Chromium and its headless shell launch normally with it). The system bus
# is left alone: it is never autolaunched, and connecting to it writes nothing. (Triage t-033: on
# dragon, libdbus has X11 autolaunch compiled out, and the /tmp/dbus-* bursts came from Bambu
# Studio, not Ariadne.)
# The posttest check scripts/check-tmp-spill.mjs only warns about new /tmp/dbus-* (other apps of the
# same user make them mid-run) and fails a run that leaves Chromium or Playwright entries in /tmp.

# Prints the canonical value of $1 (default $2), or fails when it is not under /pantheon/.
_ariadne_env_value() {
  eval "_ae_val=\"\${$1:-}\""
  [ -n "$_ae_val" ] || _ae_val="$2"
  _ae_abs=""
  case "$_ae_val" in
    /*)
      if command -v realpath >/dev/null 2>&1 && realpath -m -- / >/dev/null 2>&1; then
        # -m: resolve symlinks and "..", even when the tail does not exist yet.
        _ae_abs="$(realpath -m -- "$_ae_val" 2>/dev/null)" || _ae_abs=""
      else
        case "$_ae_val/" in */../* | */./*) ;; *) _ae_abs="$_ae_val" ;; esac
      fi
      ;;
  esac
  case "$_ae_abs" in
    /pantheon/?*) printf '%s\n' "$_ae_abs" ;;
    *)
      echo "scripts/env.sh: $1=$_ae_val is not under /pantheon/ (host rule); nothing was run" >&2
      return 1
      ;;
  esac
}

_ariadne_env() {
  # 1. Validate everything before creating or exporting anything.
  _ae_tmp="$(_ariadne_env_value TMPDIR /pantheon/scratch/tmp)" || return 1
  _ae_home="$(_ariadne_env_value ARIADNE_HOME /pantheon/shared/ariadne/home)" || return 1
  _ae_pw="$(_ariadne_env_value PLAYWRIGHT_BROWSERS_PATH /pantheon/scratch/ms-playwright)" || return 1
  _ae_npm="$(_ariadne_env_value npm_config_cache /pantheon/cache/npm)" || return 1
  _ae_uv="$(_ariadne_env_value UV_CACHE_DIR /pantheon/cache/uv)" || return 1
  _ae_sandbox="$(_ariadne_env_value ARIADNE_SANDBOX_HOME /pantheon/scratch/ariadne/sandbox-home)" || return 1
  # Optional overrides (src/lock.ts, src/paths.ts): no default, but when set they obey the same rule.
  _ae_lock=""
  _ae_runs=""
  if [ -n "${ARIADNE_LOCK:-}" ]; then _ae_lock="$(_ariadne_env_value ARIADNE_LOCK "")" || return 1; fi
  if [ -n "${ARIADNE_RUNS:-}" ]; then _ae_runs="$(_ariadne_env_value ARIADNE_RUNS "")" || return 1; fi

  # 2. Create them. ARIADNE_HOME and the sandbox HOME are Ariadne's own, so they are private
  #    whatever the caller's umask is; the others are shared with other tools and keep their mode.
  for _ae_dir in "$_ae_tmp" "$_ae_home" "$_ae_pw" "$_ae_npm" "$_ae_uv" "$_ae_sandbox"; do
    mkdir -p -- "$_ae_dir" || {
      echo "scripts/env.sh: cannot create $_ae_dir; nothing was run" >&2
      return 1
    }
  done
  chmod 700 -- "$_ae_home" "$_ae_sandbox" || {
    echo "scripts/env.sh: cannot make $_ae_home and $_ae_sandbox private (0700); nothing was run" >&2
    return 1
  }

  # 3. Export.
  export ARIADNE_REAL_HOME="${ARIADNE_REAL_HOME:-${HOME:-}}"
  export TMPDIR="$_ae_tmp"
  export ARIADNE_HOME="$_ae_home"
  export PLAYWRIGHT_BROWSERS_PATH="$_ae_pw"
  export npm_config_cache="$_ae_npm"
  export UV_CACHE_DIR="$_ae_uv"
  export ARIADNE_SANDBOX_HOME="$_ae_sandbox"
  export HOME="$_ae_sandbox"
  if [ -n "$_ae_lock" ]; then export ARIADNE_LOCK="$_ae_lock"; fi
  if [ -n "$_ae_runs" ]; then export ARIADNE_RUNS="$_ae_runs"; fi
  # No D-Bus session autolaunch (see the header). A caller's own bus is kept only when it is one
  # unix:path socket under /pantheon/: no second address (;) and no extra key (,).
  _ae_dbus="disabled:"
  case "${DBUS_SESSION_BUS_ADDRESS:-}" in
    *[\;,]*) ;;
    unix:path=/*)
      _ae_dbus_path="${DBUS_SESSION_BUS_ADDRESS#unix:path=}"
      if _ae_dbus_path="$(_ariadne_env_value _ae_dbus_path "" 2>/dev/null)"; then
        _ae_dbus="unix:path=$_ae_dbus_path"
      fi
      ;;
  esac
  export DBUS_SESSION_BUS_ADDRESS="$_ae_dbus"
  # An XDG base directory outside /pantheon would bypass the sandbox HOME; without it, tools fall
  # back to $HOME/.cache, $HOME/.config and so on.
  for _ae_xdg in XDG_CACHE_HOME XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME; do
    eval "_ae_val=\"\${$_ae_xdg:-}\""
    case "$_ae_val" in
      "" | /pantheon/?*) ;;
      *) unset "$_ae_xdg" ;;
    esac
  done
  return 0
}

# Sourced or executed? (zsh, bash, then any other POSIX shell.)
_ae_sourced=0
if [ -n "${ZSH_VERSION:-}" ]; then
  case "${ZSH_EVAL_CONTEXT:-}" in *:file*) _ae_sourced=1 ;; esac
elif [ -n "${BASH_VERSION:-}" ]; then
  if [ "${BASH_SOURCE[0]}" != "$0" ]; then _ae_sourced=1; fi
else
  case "${0##*/}" in env.sh) ;; *) _ae_sourced=1 ;; esac
fi

_ariadne_env
_ae_rc=$?
unset -f _ariadne_env _ariadne_env_value
unset _ae_val _ae_abs _ae_tmp _ae_home _ae_pw _ae_npm _ae_uv _ae_sandbox _ae_lock _ae_runs _ae_dir _ae_xdg _ae_dbus _ae_dbus_path

if [ "$_ae_sourced" = 1 ]; then
  eval "unset _ae_sourced _ae_rc; return $_ae_rc"
fi
unset _ae_sourced
[ "$_ae_rc" -eq 0 ] || exit 1
unset _ae_rc
if [ "$#" -eq 0 ]; then
  echo "Usage: scripts/env.sh <command> [args...]   (or: . scripts/env.sh)" >&2
  exit 2
fi
exec "$@"
