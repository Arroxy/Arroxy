#!/usr/bin/env bash
# Sourced by the CI scripts that download (ci-flatpak.sh, ci-package.sh):
#
#   . "$(dirname "${BASH_SOURCE[0]}")/ci-retry.sh"
#   retry_net <what> <command> [args...]
#
# Runs the command, its output passing through.  A failure whose output shows
# the network or the mirror failing (an HTTP 429 or 5xx, a reset or refused
# connection, a timeout, a name that won't resolve) is tried again, waiting
# RETRY_WAITS seconds (default "5 15 45") before each new try; a failure that
# shows none, or the last one, returns the command's status.  The last
# network failure ends with the line
#   infra: <what> failed after <n> tries: <the line that shows it>
# so the report and whoever reads the run see a network problem, not a bug of
# the branch.  This is setup, not a test: no test is retried (CONTRIBUTING.md,
# Tests).  The command must be safe to run again after a failure.
RETRY_NET='HTTP[/ ]([0-9.]+ )?(429|5[0-9][0-9])|returned error: (429|5[0-9][0-9])|Bad Gateway|Service Unavailable|Gateway Time-?out|connection (reset|refused|timed out)|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|could not resolve host|temporary failure in name resolution|network is unreachable|unexpected eof'

retry_net() {
  local what=$1 n=1 hit rc
  shift
  local -a waits
  read -r -a waits <<<"${RETRY_WAITS:-5 15 45}"
  local tries=$((${#waits[@]} + 1))
  local out status
  out=$(mktemp) status=$(mktemp)
  while :; do
    # The status goes through a file: the pipeline's own is tee's, and a
    # failing command must not end a caller that runs under `set -e`.
    { "$@" 2>&1 && echo 0 >"$status" || echo "$?" >"$status"; } | tee "$out"
    rc=$(<"$status")
    if [ "$rc" = 0 ]; then
      rm -f "$out" "$status"
      return 0
    fi
    hit=$(grep -E -i -m1 "$RETRY_NET" "$out" || true)
    if [ -z "$hit" ]; then
      rm -f "$out" "$status"
      return "$rc"
    fi
    if [ "$n" -ge "$tries" ]; then
      echo "infra: $what failed after $n tries: $(printf '%s' "$hit" | cut -c1-200)"
      rm -f "$out" "$status"
      return "$rc"
    fi
    echo "$what hit a network failure ($(printf '%s' "$hit" | cut -c1-120)): try $((n + 1)) of $tries in ${waits[$((n - 1))]} s"
    sleep "${waits[$((n - 1))]}"
    n=$((n + 1))
  done
}
