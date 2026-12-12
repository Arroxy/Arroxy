// The real-site suite: journeys against real sites, with the dev cookie
// store's throwaway accounts.  It runs only by hand (`pnpm real-site`, from
// a Mac through scripts/real-site.sh), in the release pass or when a site
// changes, never in `pnpm check` or the gate: its files end in
// `.real-site.ts`, which the root config never collects.  Files run one at
// a time, so a site never sees two at once.  A failed case is never run
// again: each case starts a daemon of its own, so a retry would go straight
// back to a site that just refused, forgetting the cooldown the core keeps,
// and a person reads every run anyway.
//
// Runs go signed in: a YouTube case fails without its site's account, and
// a case of the other sites (sites.real-site.ts) skips, naming the account.  The cases tagged `anonymous` run only when asked for with
// `--tags-filter anonymous`, which replaces the filter below, and rarely: a
// site may refuse anonymous requests from the exit a run goes out by, which
// is the site's choice for a person to judge, not a failure to work around.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.real-site.ts"],
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 300_000,
    tags: [{ name: "anonymous", description: "runs only with --tags-filter anonymous" }],
    // @ts-expect-error Vitest types tagsFilter as a command-line option only,
    // yet reads it from the config, where --tags-filter replaces it; check
    // with `vitest list --config vitest.real-site.config.ts` after an upgrade.
    tagsFilter: ["!anonymous"],
  },
});
