# Contributing to Arroxy

How Arroxy is built, and the rules every change follows, whoever makes it.

# How it's built

Ambitious ideas, simple systems: software that feels obvious. Find the real constraint, then the smallest model that makes the correct behavior unsurprising. Design by Ousterhout's _A Philosophy of Software Design_: deep modules, complexity pulled down, errors defined out of existence, no knowledge leaked across modules. Don't keep complexity because it already exists. When asked to "check with the book", weigh the design or change at hand against the book's principles and red flags. Check with the book when a change is costly to undo or others will build on it, before you build on it; each release is checked whole before it is built.

Every product rule lives in the core: any decision that, made in a client, could disagree with another client or with a newer core. An RPC handler holds no product logic: it decodes input, calls the core and maps errors. A client, the `client` package included, composes contract calls and presents what they return. Its verbs, whether buttons, CLI commands or MCP tools, send the matching action's call. It may pick links out of text; the core says what each one leads to.

The daemon's code never depends on a shell: no shell import, not even `import type`, directly or through a shared package. Lint checks the daemon's own imports. CI runs the black-box suite on Windows and macOS on Electron's binary in Node mode, as the app runs the daemon, and on Linux on plain Node, as a server runs it. Only the plain-Node run finds shell assumptions no import shows, such as reading `ELECTRON_RUN_AS_NODE`, so one hidden in code that runs only on Windows or macOS goes unseen.

Each rule is stated once, where the next person to change it will look. A rule about one module is in that module's interface comment, as what its callers can rely on. A rule that spans modules is in `ARCHITECTURE.md`, one section per subject, with its reason and, where a reader would otherwise try one, the options it ruled out; before building or changing anything a section covers, read that section.

`docs/adr/` records why a big choice was made, so no one undoes it by accident. Write one only for a decision that is hard to reverse, surprising to someone reading the code without context, and the result of a real trade-off: name it `NNNN-slug.md` with the next number, and say in one sentence what was decided and in one or two why; the rule's details stay in its home. A later decision that replaces one gets a new record, and the old one is marked superseded by it. Code cites a record by its path.

`DESIGN.md` says how screens look and why: its tokens, a colour and an icon per task state, and the rules for screens. Read it before changing the renderer or the phone web app; a token changes there first, with its reason.

# Who decides

Architectural decisions (see `GLOSSARY.md`) are the maintainer's, and so is adding, removing or replacing a dependency; when unsure whether a change is architectural, ask on an issue first. When a task or a bug's root cause needs one of them, stop and bring options instead of working around it, unless the request already decides it; from anyone but the maintainer, such a change needs the maintainer's agreement on an issue before its PR. Make every other decision yourself, within the request. Fix bugs at their root cause, not where they show. When you hand the work over, list what you left for later and each bug you found in existing code, with its root cause.

# Non-negotiables

1. Through the contract. Every feature works through the contract, so any client reaches it the same way, locally or from another device. Build remote transports only with the first remote client.
2. Every surface. Each of the renderer, the phone web app, the CLI and the MCP adapter reaches every feature once it ships. Where one truly can't offer a feature, it tells its user so, with the reason. The tray, the hotkey, the clipboard watch and the browser extension offer what fits them.
3. The daemon is invisible. On a computer, one daemon per user, started by the app, which any client opens when it needs it; quitting the app stops it. On a server, what runs it, such as a container, starts it. No stale one after an update; no lost downloads.
4. Tested as users run it. A small black-box suite drives the daemon over the contract, as clients do, through the journeys users depend on; test everything else in process, where it's faster and the test sets the clock.
5. Upgrading loses nothing: a newer core reads every database an older core wrote. Dropping a capability old Arroxy has is the maintainer's decision. Old Arroxy's data folder is never written.

# Glossary

`GLOSSARY.md` holds Arroxy's words, one meaning each. A change that brings a new idea adds its word there.

# Licence

Arroxy is AGPL-3.0-or-later (`LICENSE`). Copy code from another project only under a permissive licence, such as MIT, BSD, Apache-2.0 or the Unlicense (yt-dlp's), keeping any notices it has. Never copy copyleft code (GPL, AGPL, LGPL, MPL and the like), such as gallery-dl's: read it for ideas and write the code fresh.

# Comments

In the spirit of PostgreSQL, SQLite and Redis: only what code can't say (contracts, why, invariants, non-obvious design). Every module, and every exported function, type and contract schema, gets an interface comment unless its name and types already say all a caller needs. Never narrate code; prefer types, tests or assertions when they can express the rule. Never comment on the edit itself. Keep existing comments unless wrong.

# Hit every surface

The most common defect is a change that works on the path you tested and is missing everywhere else. Before calling a change done, say which of these applied:

- Clients: every client in the glossary that exists.
- Entry points: a UI control usually also needs a CLI command and an MCP tool, maybe a tray item or hotkey.
- Contract: anything crossing the wire is in the contract package. Change it and every client follows.
- Transports: each one in the glossary that exists behaves differently.
- Engines: a downloader-shaped feature needs a decision per downloader, even if it is "not supported".
- Reverse states: a way in needs a way out and a way to see it. Pause needs resume; turning start at login on needs turning it off.
- Usage reports: a new feature brings its own mark, its name alone, so that we can see whether anyone uses it.

# Use it cold

Whoever built a surface knows the contract, so it can't see the jargon and gaps a newcomer hits. Before calling a change to what users read or type done, use it as someone who knows only what Arroxy is for: from `arroxy --help` or the first screen, do the everyday jobs end to end (add a link, follow it, pause and resume, find the file) with only what it shows, and make the usual mistakes (a typo, a missing argument, no core running). It passes when:

- It speaks the Glossary's words for what users do, never the contract's or the code's (call, ref, payload) or raw template text (`{output}`).
- Top-level help shows a copyable example of the everyday job.
- An error comes first, short, and ends with the command that shows the full help instead of printing it; with no core running, it says how to start one.
  Report the commands you ran.
- At scale too: a screen that lists tasks, entries or files is also used with hundreds, mixed in state and site, and each recovery job (retry what failed, act on one site's or one cause's tasks, carry on after a fix) has an action budget: a window test counts Retry's, and the others are counted by hand. A job that takes one action per task fails it.

# Fast with big lists

A playlist, a channel or Downloads can hold thousands of entries. Whatever lists, searches, selects or acts on them stays quick at that size on every surface: Downloads, an open playlist, the Add panel's entries, the phone web app, and the core, CLI and MCP calls behind them.

- Before a change to any of these lands, measure it with 5,000 entries, mixed in state and site, beside the commit it started from, on the same machine, one after the other: open the list, scroll it, type in Find, select all, act on the selection, and let one download progress while the list is open. The report gives both sets of numbers, and a review of the change asks for them.
- It passes when the first rows show within a second, a click or a typed letter shows its effect within 100 ms, scrolling never waits, and nothing got slower beyond the noise between two runs. What the change made slow is fixed before it lands; what was slow already becomes an item with its numbers.
- The gate holds it by counting, never by time, which a loaded runner changes: how many rows redraw when one download changes, how many records a page reads, how large one answer gets. None of these grows with the list.
- The usual causes: a row that reads the whole store, a call that reads every record to answer one page, an answer with no limit on its size, and one request or one process per entry.

# Traps

- Start this checkout's dev daemon with `pnpm dev start` and stop it with `pnpm dev stop`: it sends `stop` to the daemon this checkout's discovery file names, so it drains as on Quit, and kills by PID only a daemon that doesn't answer, and only while that PID still runs this checkout's daemon. Kill any other process only by a PID you started or one the request names. Never kill by name, path or pattern (`pkill -f`, `pgrep | kill`): that also hits other worktrees' daemons, any installed Arroxy, and your own tools.
- Never point a dev daemon or a dev client at the real per-user data folder or socket, or at old Arroxy's data folder: they hold a real user's downloads and profiles. Use this checkout's own data folder, seeded from a copy: `pnpm dev start --seed <folder>` copies in with every link followed, never symlink, because through a symlink the dev daemon writes to the real data.
- The dev cookie store (a folder of one Netscape cookies file per site, outside every worktree; the `dev` config reads its path from an environment variable, so no personal path is committed) should hold only throwaway accounts, and its sign-ins are live. Never commit, log or record cookies, and never write to the store; copy from it. Never take cookies from a browser profile a person uses (`--cookies-from-browser`): it is signed in to real accounts. A test of the Browser source reads a Firefox profile the test made, since a Chrome-family profile opens with an OS key-store key that also opens the person's own profiles.
- The `electron` package's install script is allowed in `pnpm-workspace.yaml` for that package alone. Every other script stays blocked and the release-age delays stay on; if `ignore-scripts` still blocks it, say so instead of adding a wider override.
- The dev renderer reaches the dev daemon through a same-origin path, never a host or port built into the bundle. A built-in `localhost` works in your browser and breaks every browser on another device.
- The renderer's shadcn is on Base UI, not the Radix version most examples show. Use the repo's pinned CLI (`pnpm exec shadcn`), never `shadcn@latest`; before writing or changing a renderer control, run `pnpm exec shadcn search <name>` and `pnpm exec shadcn docs <name>` in `packages/renderer`, which point to the Base UI docs.
- The renderer's data grids are TanStack Table (v9) for selection, filtering, sorting and sizing, with shadcn's Table for the look; the queue stays a TanStack Virtual list.
- TanStack packages ship skills that match the installed version: before changing code that uses one, read the relevant `SKILL.md` under `node_modules/@tanstack/<package>/skills/`. Never run `@tanstack/intent@latest`: it fetches a new tool on every run, past the lockfile and the install delay.
- Configs start from each tool's defaults; add a rule only when a real need shows up. Every dependency version lives once, in the catalog in `pnpm-workspace.yaml`; Effect's packages stay on one minor.

# Tests

- A logic, data, state or protocol bug fix starts with a failing test: the fewest that fail on the base branch, in an existing case where one fits, shown failing there with `pnpm red` and the run quoted in your report. That run is the fix's proof. The test itself is committed only when it passes the keep rule below; a report that keeps none says `Tests kept: none`, which is normal. A purely visual bug gets before/after captures as proof, and no test.
- A test's name is a promise the maintainer reads without the code: its assertions check all of it and little else. Extend before you add: when an existing test covers the same behavior its name states, add a row or an assertion there; a new behavior gets its own test, named for it.
- A behavior that spans choices gets one row for each sort of choice the glossary tells apart, such as an item's (quality, frame rate) and a list's own (How many, Order, Entries), each set in a layer other than the task's own: a test of one sort passes while another sort is broken, and with nothing set, a wrong layer still shows the right answer.
- Keep a test only when both hold. First, you can name a plausible wrong change to product code, or a change at a site or tool it runs against, that fails it and that the types, the schemas, lint and the other tests all miss. Second, a user would meet that break and we would stop other work to fix it, or it guards what is costly to break: a person's files, data or sign-ins, the upgrade path, what leaves the computer, or the landing tools. A second case on a path a kept test already runs stays only when a user loses something different in it.
- A reviewer who asks for a test names the break it would catch and why the kept checks miss it. A review of tests may always ask for fewer.
- Take each expected value from what a user or the contract is promised (an interface comment, `ARCHITECTURE.md`, the glossary, a reported symptom, a real tool's real output), never from rereading the code under test. A test that restates an internal table, list or command line protects nothing: test what the table makes a user see.
- When a test fails, the test or the code is wrong: find out which before changing either, and read the error before calling a failure unrelated. Removing a check to make a run pass is worse than leaving it red. If a test is wrong, fix it and say in your report, and in the commit's `Tests removed:` paragraph, which check changed and why; if you can't tell which side is wrong, stop and ask.
- A test or CI job passes only when it observed the expected end state. Running nothing, skipping everything or reporting no verdict is a failure, unless the gate job decided the suite doesn't apply to the change.
- A new suite joins the gate job, which always runs and is the one CI check `next` requires. A required CI check that some PRs never report blocks them, and a suite outside the gate can fail unnoticed.
- Tests wait for events, never for time: no sleeps or hand-written polling loops. A test's time limit guards against a hang and is set once for its group in `vitest.config.ts`, well past what a loaded runner takes: 60 s in process; 120 s for tests that start processes (the black-box suite, the real-tool and shell journeys, the spawner, Force stop) and for the renderer's screen journeys (`packages/renderer/test/screens`), for the browser, daemon and site each starts; 300 s for the packaged app's, which install it for real. Never set a timeout on one test. The window tests' shared wait (`window.ts`, `journey.ts`) is a hang guard too, a third of their limit, and moves with it. Wait on `watch` events or `arroxy task wait`; in the browser, wait on the UI state through the test framework's own wait. Behavior that depends on time, such as retry backoff, pacing and the grace on Quit, is tested in process, on a clock the test controls. Time-based waits flake on a loaded runner and slow every run.
- Deterministic tests never reach the real network: they use the fixture site, and the deny proxy fails any that try. They run each engine the app ships, not only the fakes, so a change an engine's tool rejects fails the gate. Only real-site tests use real sites and cookies.
- A fixture says where it came from: `captured` only for output a script recorded from the real tool or site, with its version, date and command; anything else says it is hand-written and what it is modeled on.
- A black-box test earns its place by crossing what in-process tests can't: the process boundary, a restart, the wire or the real tools. A rule the core decides is tested in process; a black-box test checks it only as far as its journey needs. Each black-box test sets up its own state and passes when run alone.
- Migrations are never edited, squashed or deleted once released, and a test upgrades a database saved from each release to the current schema: a user may skip any number of versions.
- Tests never retry in the gate: a test that fails once fails the run, because a retry hides the bug. Fix a flaky test, or skip it with why on the line above, `// quarantine: <why>`, in words: cite the public GitHub issue as `#N` where one tracks the flake; otherwise the issue that tracks it names the test. Only real-site tests, which never gate, may retry. One case in the landing queue runs a stack again: when its failing test passed alone on the stack's own tip, no entry breaks it, and halving would only run the same changes again in pieces, so the queue runs the stack once more; when that passes, the stack lands and the test is filed as a flaky-test bug, named with its jobs and its red and green runs, so the flake is filed, not hidden; when it fails again, the search halves as for any red. The release gate has a case of its own: a red run of its candidate whose only failures are at most three test files counts as passed once each file passes three times in a row alone, on that commit and each system it failed on (`scripts/gate/race.ts`); one more failure is a break, and someone reads the failure before the release closes, since a race in the app passes a repeat too.
- A flaky test is a bug, in the product or in the test. Before quarantining one, triage it from what its red job kept (the run's `evidence-<job>` artifact: each failed journey's trace and its daemon's and site's logs) into a product race, which a user can meet, or a test race, which only the test's own timing makes. Its owner is whoever the triage names, not the branch that last changed its file, and fixes it before their next feature; one still open after 3 days goes to the maintainer. A product race's fix comes with a test that holds its window open.
- A slow test slows every run but fails none: only its time limit fails it. Each group also has a budget in `vitest.config.ts`: 5 s in process, 30 s for tests that start processes, 45 s for screen journeys, and 120 s for the packaged app and the slowest real-tool journeys. `pnpm land --status` names each test past 40% of its budget at `next`'s tip. One past it in 3 of its job's latest 5 queue runs is slow for good, an item for whoever last changed it, due in 3 days as a flaky test's is: make it faster or split it, never raise its budget. A gate job still fails for a log whose tests it can't read, as a run with no verdict fails.
- `pnpm mutants` (Stryker) shows tests that run but check nothing; run it by hand, never in the gate. Property tests stay hand-made and seeded; no property-test library.
- Locally, run `pnpm check:static` and the tests that cover your change. On macOS a run leaves out the tests that open Arroxy's window (the shell journeys and the packaged app's) and says so: run them in a macOS VM, with `ARROXY_APP_TESTS_HERE=1`. The full suite runs on `queue`, once for a group of finished branches, on Linux and Windows, and by hand; nothing runs on `next` or on a work branch's push. Two parts of it run there on Linux alone: the renderer's screens tests, which the release gate also runs on macOS and Windows, and the tests of `pnpm land`, the queue and the release gate, since those never run on Windows, but for the few of what a Windows machine does run (`notOnWindows` in `vitest.config.ts`). Of the queues with work in flight, which the upgrade test opens, Windows takes those saved on Windows, and the other systems those saved on macOS.
- When every file a group changed is one the app can't read, such as the README (`scripts/queue/short.ts` keeps that list), its run is the source checks and the tests that read those files.
- The window tests (`packages/renderer/test/screens`) hold the everyday jobs, where a user would lose something, and a check holds them to 64 beside the six layout walks: a new one takes the place of one that guards less. How a screen looks and reads is tried by hand before a release. A check holds those that start the real app the same way: 43 open its window (`*.journey.test.ts`) and 19, a table of cases counted as one, install, update or remove the packaged one (`*.package.test.ts`), where only a test of an update from an older release may raise the number, with the maintainer's yes.
- A new screens test file says in its `// Shows:` line which screen folders its journeys draw and act on: `pnpm land` picks by it which screens tests it runs for a branch while it waits in the queue.
- `pnpm check` runs typecheck, lint, the format check and every test, for when you want the whole suite.

# Docs

- Most code changes need no doc change. Before adding a paragraph, ask what the next person to change the code would get wrong without it. No feature lists, file catalogs or PR summaries.
- When a documented decision changes, rewrite or remove the text. Don't append a second account. An ADR is the exception: a new one supersedes it.
- Don't commit plans, research notes or scratch files. A merged PR is the implementation record.
- Nothing in the repo points to what its readers can't open, such as a private decision or an item number: state the reason in words, or cite an ADR by its path or `ARCHITECTURE.md` by its section. `pnpm refs-check` refuses new ones.
- The repo's docs never name the maintainer or their paths and hosts: write "the maintainer".

# Commits

- Conventional commit titles in plain language: `fix(core): paused tasks resume after an update`.
- Never create or push a `v*` tag: a tag publishes a release to every install.
- A branch's `Reviewed:` trailer says what review it had, or that it is read with the release; whoever writes a change decides whether it needs a fresh reviewer before it lands. `pnpm land` refuses a branch that changes more than docs and tests without the trailer. `pnpm land <branch> --unreviewed "<why>"` lands it anyway, and the queue's log, `pnpm land --status` and the flow's digest count each such landing, `--front` included.

# Pull requests

- Until Arroxy has a contributor licence agreement, PRs that change code wait for it; issues are welcome.
- Open a PR only when asked, one per request; one PR does one thing.
- Branch from the default branch and open PRs against it; feature branches are short-lived.
- UI changes carry before/after images; motion or timing, a short video. Upload them to the PR; never commit PR-only assets.
