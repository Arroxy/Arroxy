#!/usr/bin/env bash
# CI on Linux, after checkout and ci-install: sets up what the Flatpak's
# build needs (packages/shell/package/flatpak.ts): flatpak with Flathub's
# runtime, its SDK and the Electron base app, installed for every user, so
# the packaged journey's `flatpak install --user`, in a home of its own,
# finds the runtime.  desktop-file-utils lets the export check the
# launcher.  A runner that sets ARROXY_CI_MIRROR fetches Flathub through it,
# checked against Flathub's signing key.  Runs as root, or through sudo.
#
#   bash scripts/ci-flatpak.sh
set -euo pipefail
mirror=${ARROXY_CI_MIRROR:-}
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
{ command -v flatpak && command -v ostree; } >/dev/null ||
  { as_root apt-get update -qq && as_root apt-get install -y -qq --no-install-recommends flatpak ostree bubblewrap desktop-file-utils >/dev/null; }
flathub=${mirror:+$mirror/dl.flathub.org/repo/}
flathub=${flathub:-https://dl.flathub.org/repo/}
# A download that hits a network failure (the mirror's 502 among them) is
# tried again a few times (ci-retry.sh).
. "$(dirname "${BASH_SOURCE[0]}")/ci-retry.sh"
key=$(mktemp)
# The key file itself, not the .flatpakrepo that also carries it: Flathub's
# CDN has answered the .flatpakrepo with a redirect to itself (2026-12-04).
fetch_key() { curl -fsSL -o "$key" "${flathub}flathub.gpg"; }
retry_net "Flathub's key" fetch_key
# The key comes through the mirror, so it must be Flathub's own: its
# fingerprint as https://dl.flathub.org/repo/flathub.gpg served it on
# 2026-11-17 and 2026-12-04, fetched directly.
fpr=$(gpg --show-keys --with-colons "$key" | awk -F: '$1 == "pub" { p = 1; next } $1 == "fpr" && p { print $10; p = 0 }')
[ "$fpr" = 6E5C05D979C76DAF93C081354184DD4D907A7CAE ] ||
  { echo "Flathub's key from ${flathub} isn't Flathub's signing key" >&2; exit 1; }
retry_net "Flathub's remote" as_root flatpak remote-add --system --if-not-exists --gpg-import="$key" flathub "$flathub"
rm "$key"
# Flathub's summary moves its remote to dl.flathub.org (`xa.redirect-url`),
# which a runner behind the mirror can't reach; an address set by
# remote-modify stays (its `url-is-set`).  remote-add's own option for it
# is misspelled in flatpak 1.16 (`--no-follow_redirect`).
as_root flatpak remote-modify --system --url="$flathub" flathub
refs=$(node packages/shell/package/flatpak.ts refs)
# shellcheck disable=SC2086
retry_net "the Flatpak runtime pull" as_root flatpak install --system -y --noninteractive flathub $refs
