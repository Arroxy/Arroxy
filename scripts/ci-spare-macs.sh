#!/usr/bin/env bash
# For a run on GitHub that asks for several kinds of Mac at once, its jobs named
# `mac (<runner>)`, of which one does the work: waits until a job passes the
# step <taken>, which shows that one has it, then hands on the kinds still
# waited for, as the output `waiting`, a JSON list, empty when none is.
#
# GitHub ends a job no machine came for only after 15 minutes, holds the run
# until then and calls it failed.  It has no call to end one job, but a job that
# joins another's concurrency group with `cancel-in-progress` ends that one at
# once, also while it waits for a machine.  So each Mac's job has a group of its
# own, `spare-mac-<run>-<runner>`, and a job for each of `waiting` joins it.
# GitHub then calls the run cancelled, which is neither failed nor passed: the
# last job, that every package or verdict needs, says which.
#
#   GITHUB_TOKEN=<with actions: read> bash scripts/ci-spare-macs.sh <taken>
set -euo pipefail
taken=$1
url="$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT/jobs?per_page=100"
while true; do
  # An answer that doesn't come is asked for again; the job's time limit ends it.
  waiting=$(curl -fsS -m 30 -H "Authorization: Bearer $GITHUB_TOKEN" "$url" | jq -c --arg taken "$taken" '
    [.jobs[] | select(.name | startswith("mac ("))]
    | if any(.[].steps[]?; .name == $taken and .conclusion == "success")
        or (length > 0 and all(.[]; .status == "completed"))
      then [.[] | select(.status == "queued") | .labels[0]]
      else empty end') || waiting=
  [ -z "$waiting" ] || break
  sleep 10
done
echo "still waited for: $waiting"
echo "waiting=$waiting" >>"$GITHUB_OUTPUT"
