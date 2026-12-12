// Cores that send usage reports, as a packaged app's daemon does
// (`--reports-url`), in the place the test says the computer is
// (`--os-region`, which only test cores take): one where the law asks first,
// so the queue's record carries the question and nothing is sent until it is
// answered, and one where the user is told, so reports go out from the start
// with a notice that turns them off.  The address is the fixture
// site's, which has no collector: a report fails to send and is kept.
// Every other scenario has no address, as a source run has none.

import { Effect } from "effect";
import { HOST } from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

/** The flags of a core that sends usage reports, as a packaged app's does, in `region`. */
export const reportingFrom = (region: string) => [
  "--reports-url",
  `http://${HOST}/collect`,
  "--os-region",
  region,
];

export const usageReportsAsk: Scenario = {
  about:
    "a core in Germany, which asks before it sends usage reports: nothing is sent until answered",
  daemon: () => reportingFrom("DE"),
  build: () => Effect.succeed({ refs: [] }),
};

export const usageReportsTold: Scenario = {
  about: "a core in Britain, which sends usage reports from the start and tells the user",
  daemon: () => reportingFrom("GB"),
  build: () => Effect.succeed({ refs: [] }),
};
