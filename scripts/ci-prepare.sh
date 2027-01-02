#!/usr/bin/env bash
# CI, after checkout, from the repository's root: installs the packages
# (scripts/ci-install.sh) and builds this runner's tools cache into
# <folder>, signed with a key made for this run (<folder>.pem), for
# ARROXY_DEV_TOOLS.  Node makes the key: macOS's
# LibreSSL can't.  On Windows it then moves the job's temp folder and the
# user's known folders to paths in Cyrillic and Chinese for every later step
# (scripts/ci-windows-paths.ts).
#
#   bash scripts/ci-prepare.sh <folder>
#
# A runner that sets ARROXY_CI_MIRROR (the project's runners do: a
# read-through cache on their gateway) fetches npm tarballs and the tools'
# assets through it.  The lockfile's integrity hashes and the pinned SHA-256s
# still decide, so the cache can't change what is installed or built.
set -euo pipefail
out=$1
mirror=${ARROXY_CI_MIRROR:-}
bash scripts/ci-install.sh
# The renderer's screen checks drive a Chromium (packages/renderer/test/screens),
# the browser extension's journeys a Firefox too (packages/extension/test):
# the runners reach no Playwright download, so Linux takes Debian's and
# Windows has Edge. None is pinned: the checks drive keys and focus,
# which hold across versions, and a runner resets each job.
# zsh, for the arroxy command's checks of zsh's startup file (packages/shell).
if [ "$(uname -s)" = Linux ]; then
  missing=""
  command -v chromium >/dev/null || missing="$missing chromium"
  command -v firefox-esr >/dev/null || missing="$missing firefox-esr"
  command -v zsh >/dev/null || missing="$missing zsh"
  # A virtual display, for the packaged app (scripts/ci-package.sh).
  command -v xvfb-run >/dev/null || missing="$missing xvfb xauth"
  # Subversion and its server, for the packing of a Subversion source part
  # (scripts/tools/sources.test.ts).
  command -v svnserve >/dev/null || missing="$missing subversion"
  # gpgv, for the check of yt-dlp's signed checksums (scripts/tools/ytdlp.test.ts).
  command -v gpgv >/dev/null || missing="$missing gpgv"
  [ -z "$missing" ] ||
    { apt-get update -qq && apt-get install -y -qq --no-install-recommends $missing >/dev/null; }
fi
# macOS's loopback has only 127.0.0.1; the shell's client-hint journeys
# (packages/shell/test/hintSite.ts) also use 127.0.0.2 and 127.0.0.3.
if [ "$(uname -s)" = Darwin ]; then
  for address in 127.0.0.2 127.0.0.3; do sudo -n /sbin/ifconfig lo0 alias "$address" up; done
fi
# Electron's own binary, which the black-box run on Electron (Node mode) and
# the shell's journeys start: the package's install script is blocked like
# every script, and the runners reach no GitHub download but through the mirror.
node scripts/ci-electron.ts
# linux-x64, win32-x64, darwin-arm64: the manifest's own platform names.
platform=$(node -p 'process.platform + "-" + process.arch')
mkdir -p "$out"
node -e '
  const { generateKeyPairSync } = require("node:crypto"), fs = require("node:fs");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  fs.writeFileSync(process.argv[1] + ".pem", privateKey.export({ type: "pkcs8", format: "pem" }));
  fs.writeFileSync(process.argv[1] + "/manifest.pub", publicKey.export({ type: "spki", format: "pem" }));
' "$out"
node scripts/tools/build.ts --key "$out.pem" --out "$out" --platforms "$platform" \
  --base-url http://fixture.test/tools --quick ${mirror:+--mirror "$mirror"}
node scripts/ci-windows-paths.ts
