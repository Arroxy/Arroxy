#!/usr/bin/env bash
# For one of a run's jobs named `mac (<runner>)`, each on another kind of Mac:
# whether it is the one that came first, as the output `mine`, `yes` or `no`.
#
# Every job reads the same answer out of what GitHub says of them all: the first
# to have started, by the job's number where two did in one second.  GitHub may
# show a job as started a moment after it did, to one asker before another, so
# none decides until half a minute after its own start: every job that started
# before it, or with it, shows by then.
#
# A job that ended without passing its step `test` is passed over: one that
# broke, and one that left the work to another.  So a Mac that breaks as it
# starts gives way to any that still decides, and a failed Mac's job run again
# by hand tests.  One that breaks once the others have ended is followed by
# none: the run then has no Mac's verdict, says so in its job `place`, ends red
# and publishes nothing, and the next hourly run starts afresh.
#
# An artifact's name can't tell the jobs apart: GitHub gives one name to every
# job of a run that asks for it.
#
#   GITHUB_TOKEN=<with actions: read> MAC=<runner> bash scripts/ci-first-mac.sh
set -euo pipefail
url="$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT/jobs?per_page=100"
for _ in $(seq 40); do
  first=$(curl -fsS -m 30 -H "Authorization: Bearer $GITHUB_TOKEN" "$url" | jq -r --arg me "mac ($MAC)" '
    [.jobs[] | select(.name | startswith("mac ("))
      | select(.status == "in_progress"
          or (.conclusion == "success" and any(.steps[]; .name == "test" and .conclusion == "success")))]
    | if any(.[]; .name == $me and now - (.started_at | fromdateiso8601) >= 30)
      then min_by([.started_at, .id]).name else empty end') || first=
  [ -z "$first" ] || break
  sleep 5
done
[ -n "$first" ] || { echo "GitHub doesn't say which Mac came first" >&2; exit 1; }
if [ "$first" = "mac ($MAC)" ]; then mine=yes; else mine=no; fi
echo "$first came first"
echo "mine=$mine" >>"$GITHUB_OUTPUT"
