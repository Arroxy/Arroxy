---
status: accepted
---

# TypeScript and Effect throughout

Every part of Arroxy is TypeScript on Effect, run on Node, with Electron as the shell and SQLite through Node's built-in `node:sqlite`. One language lets the contract be one Effect Schema that the core and every client import, validated on both sides with no code generation. Electron is the shell because Explore needs embedded Chromium and release 1 installs over old Arroxy, and Node won over Bun because Bun's risks sit where Arroxy is busiest, in Windows pipes and child processes.
