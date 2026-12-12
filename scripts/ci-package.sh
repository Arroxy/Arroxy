#!/usr/bin/env bash
# CI, after checkout and ci-prepare: builds this OS's unsigned packages
# into <folder> (packages/shell/package/build.ts), which is what the
# packaged journeys run.  A runner that sets ARROXY_CI_MIRROR fetches Electron, the
# packager's tools and Flathub's runtimes through it; each is checked
# against the hashes the packages pin, or Flathub's signing key, so the
# cache can't change what is built.
#
#   bash scripts/ci-package.sh <folder>
set -euo pipefail
out=$1
mirror=${ARROXY_CI_MIRROR:-}
if [ -n "$mirror" ]; then
  export ELECTRON_MIRROR="$mirror/github.com/electron/electron/releases/download/"
  export ELECTRON_BUILDER_BINARIES_MIRROR="$mirror/github.com/electron-userland/electron-builder-binaries/releases/download/"
  # The mirror is the gateway's cache, plain HTTP inside the runner network.
  export ELECTRON_BUILDER_BINARIES_ALLOW_HTTP=true
fi
# Fast compression: electron-builder packs every archive (the zip, Windows'
# app archive, the dmg) at its highest level by default, and build.ts the
# tar.gz the same (tarGz.ts); the tar.gz's single-threaded gzip alone cost
# each Linux job two minutes.  The
# journeys unpack and run what is built at any level; a release build
# keeps electron-builder's own.
export ELECTRON_BUILDER_COMPRESSION_LEVEL=1
case "$(uname -s)" in
  Linux) platform=linux ;;
  Darwin) platform=mac ;;
  *) platform=win ;;
esac
# The runner's own architecture (the macOS runner is arm64).
arch=$(node -p "process.arch")
# The downloads below, Electron's and the packager's tools among them, are
# tried again when the network or the mirror fails (ci-retry.sh).
. "$(dirname "${BASH_SOURCE[0]}")/ci-retry.sh"
if [ "$platform" = linux ]; then bash scripts/ci-flatpak.sh; fi
retry_net "the package build" node packages/shell/package/build.ts --platform "$platform" --arch "$arch" --out "$out"
# The newer release the update journeys' feed lists, of each package the
# table marks for it.  Assigned first: `set -e` ignores a failing command
# substitution in a `for` list, which would build no feed and say nothing.
targets=$(node packages/shell/package/packages.ts feed-builds "$platform" "$arch")
for target in $targets; do
  retry_net "the feed's package build" node packages/shell/package/build.ts --platform "$platform" --arch "$arch" --target "$target" \
    --version 0.0.1-next --out "$out/feed"
done
