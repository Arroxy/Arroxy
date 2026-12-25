#!/bin/sh
# Runs the real-site suite, or the capture script, in the Linux dev sandbox:
# the real tools never run on a Mac (scripts/sbx-test.sh), and both reach
# real sites, so run them by hand, in the release pass or when a site
# changes, never as a gate.
#
#   scripts/real-site.sh [vitest args]                     the suite, signed in
#   scripts/real-site.sh --tags-filter anonymous           its anonymous cases,
#                                                          rarely, judged by a person
#   scripts/real-site.sh capture <out dir> <name>=<kind>:<link> ...
#                                                          captures into <out dir> here
#
# The dev cookie store (packages/dev/src/cookies.ts) is the folder
# ARROXY_DEV_COOKIES names here, read by scripts/dev-cookies.ts.  Each run
# copies the sites the suite signs in to (SITES) into a folder of its own
# in the sandbox, which also holds every temp folder the run makes (a
# daemon keeps its own copy of a sign-in in its data folder), and removes
# it however the run ends; each site's line on stderr says whether it is
# signed in.
set -eu
sbx=${ARROXY_SBX:-arroxy}
here=$(cd "$(dirname "$0")" && pwd)
SITES="youtube tiktok instagram reddit"
say() { printf 'real-site: %s\n' "$*" >&2; }

# The slot sbx-test.sh would wait for, taken before the sign-ins are copied, so
# they don't lie in the sandbox while the run waits.  Half of one: the suite
# mostly waits for the sites.
slot=$(node "$here/heavy.ts" take --pid $$ --label "real-site suite" --small </dev/null)
if [ "$slot" != none ]; then export ARROXY_HEAVY_HOLDER="$slot"; fi

# The folder's path is picked out by its marker, so whatever else sbx
# prints on stdout, such as its start-up line when it starts a stopped
# sandbox (seen once), can't reach it.
dir=$(sbx exec "$sbx" sh -c 'd=$(mktemp -d) && echo "arroxy-dir=$d"' 2>/dev/null |
  sed -n 's|^arroxy-dir=\(/tmp/tmp\.[A-Za-z0-9]*\)$|\1|p') || dir=
if [ -z "$dir" ]; then
  say "couldn't make a folder in the sandbox \"$sbx\": is it set up? (sbx ls)"
  exit 69
fi
cleanup() { sbx exec "$sbx" rm -rf "$dir" >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
sbx exec "$sbx" mkdir -p "$dir/tmp" "$dir/cookies"

if [ "${1:-}" = "capture" ]; then
  shift
  if [ $# -lt 2 ]; then
    say "usage: scripts/real-site.sh capture <out dir> <name>=<kind>:<link> ..."
    exit 64
  fi
  out=$1
  shift
  # The captures come back as base64 between two marker lines, so whatever
  # else the sandbox's shell prints on stdout can't corrupt them.
  got=$(mktemp)
  "$here/sbx-test.sh" -- env TMPDIR="$dir/tmp" sh -c '
    set -e
    d=$1; shift
    mkdir -p "$d/captures"
    node packages/engine-ytdlp/test/capture.ts "$d/captures" "$@" >&2
    echo "-----BEGIN CAPTURES-----"
    tar -cf - -C "$d/captures" . | base64
    echo "-----END CAPTURES-----"
  ' _ "$dir" "$@" >"$got" || { status=$?; rm -f "$got"; exit "$status"; }
  mkdir -p "$out"
  sed -n '/^-----BEGIN CAPTURES-----$/,/^-----END CAPTURES-----$/p' "$got" |
    sed '1d;$d' | base64 -d | tar -xf - -C "$out"
  rm -f "$got"
  exit 0
fi

# Each site's file as one line, `<site> <path>`, copied into the sandbox
# readable only by its user.
lines=$(node "$here/dev-cookies.ts" $SITES)
cookies=
if [ -n "$lines" ]; then
  while read -r site file; do
    sbx exec -i "$sbx" sh -c 'umask 077; cat >"$1"' _ "$dir/cookies/$site.txt" <"$file"
  done <<EOF_LINES
$lines
EOF_LINES
  cookies="$dir/cookies"
fi
"$here/sbx-test.sh" -- env TMPDIR="$dir/tmp" ${cookies:+ARROXY_DEV_COOKIES="$cookies"} pnpm real-site "$@"
