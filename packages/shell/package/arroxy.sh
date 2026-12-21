#!/bin/sh
# The `arroxy` command inside the macOS app bundle, in Contents/Resources:
# the CLI on the bundle's own binary in Node mode, wherever the bundle lies,
# found through any links to this file, such as the one Homebrew's cask
# makes in its bin folder (scripts/channels.ts).  `ARROXY_COMMAND` names the
# file it was started as, which the CLI shows as the command an agent host
# runs (packages/os/src/hostCommand.ts).
f=$0
while [ -L "$f" ]; do
  l=$(readlink "$f")
  case $l in
    /*) f=$l ;;
    *) f=$(dirname "$f")/$l ;;
  esac
done
here=$(CDPATH= cd -- "$(dirname -- "$f")" && pwd -P)
case $0 in
  /*) command=$0 ;;
  *) command=$here/arroxy ;;
esac
ARROXY_COMMAND=$command ELECTRON_RUN_AS_NODE=1 exec "$here/../MacOS/Arroxy" "$here/app/dist/cli.js" "$@"
