#!/usr/bin/env bash
# What a published Arroxy's own real-tool tests say of the list a tools run is
# about to publish, or of the one that is out (tools-intel.yml):
# `verdict/<release>_<system>` holds `success` or `failure`, and the list's
# hash, so that no other list goes out on it.  Anything else that goes wrong
# ends this without one, as it says nothing of the tools.
#
#   WHAT=<as in update.ts> BUILDS=<what look found> LIST_SHA256=<the built list's> bash src/scripts/tools/test-release.sh <release> <ref> <system>
#
# Run in a job of tools.yml or tools-intel.yml from the folder that holds this
# repository as `src` and the build as `built`.  <ref> is the release's tag, or
# empty for this run's own commit.  One release after another may be tested in
# the same folder.  VITEST_ARGS, if any, goes to vitest too.  With `served` as
# WHAT, BUILDS isn't read.
set -euo pipefail
release=$1 ref=${2:-$GITHUB_SHA} system=$3
code=$PWD/release-$release tools=$PWD/cache-$release

git init -q "$code"
git -C "$code" config core.autocrlf false
git -C "$code" fetch -q --depth 1 "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY.git" "$ref"
git -C "$code" checkout -q --detach FETCH_HEAD
(cd "$code" && bash scripts/ci-install.sh && node scripts/ci-electron.ts)
node src/scripts/tools/update.ts cache --release "$release" --folder built --out "$tools"

# The daemon runs on Electron's executable where the app does so (check.yml);
# the screens' journeys need a browser and test no tool.
if [ "$RUNNER_OS" != Linux ]; then
  ARROXY_BLACKBOX_RUNTIME=$(cd "$code/packages/shell" && node -p 'require("electron")')
  export ARROXY_BLACKBOX_RUNTIME
fi
# GitHub's Windows gives its temp folder by a short name (`RUNNER~1`), which no
# path a tool or Windows says back equals.
if [ "$RUNNER_OS" = Windows ]; then
  export TEMP="$RUNNER_TEMP" TMP="$RUNNER_TEMP"
fi
verdict=success
(cd "$code" && ARROXY_DEV_TOOLS="$tools" npx vitest run .tools.test. "--project=!screens, real tools" ${VITEST_ARGS:-}) ||
  verdict=failure
mkdir -p verdict
echo "$verdict $LIST_SHA256" >"verdict/${release}_$system"
echo "Arroxy $release on $system: $verdict"
