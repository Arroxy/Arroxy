#!/usr/bin/env bash
# CI, after checkout, from the repository's root: installs the packages with
# the pnpm the repository names, on a Node they run on.  A runner that sets
# ARROXY_CI_MIRROR fetches npm tarballs through it; the lockfile's integrity
# hashes still decide what is installed.
#
#   bash scripts/ci-install.sh
set -euo pipefail
mirror=${ARROXY_CI_MIRROR:-}
# The runner's Node must be one the packages run on (jsdom, in the bgutils
# tool, needs 24.15), or the gate tests what no user runs.
node -e '
  const [min] = require("./package.json").engines.node.match(/[\d.]+/);
  const n = (v) => v.split(".").map(Number);
  const [a, b] = [n(process.versions.node), n(min)];
  if (a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && (a[2] ?? 0) < (b[2] ?? 0))))) {
    console.error(`Node ${process.versions.node} is older than ${min}, the packages\x27 floor`);
    process.exit(1);
  }
'
pm=$(node -p 'require("./package.json").packageManager')
# A runner image may ship the right pnpm (the macOS one does: its network
# reaches no package documents).
[ "pnpm@$(pnpm --version 2>/dev/null)" = "$pm" ] ||
  npm install -g "$pm" ${mirror:+--registry "$mirror/registry.npmjs.org/"}
pnpm install --frozen-lockfile ${mirror:+--registry "$mirror/registry.npmjs.org/"}
