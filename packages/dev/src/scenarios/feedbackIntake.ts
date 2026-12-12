// A core that offers feedback: it starts with the address of the fixture
// site's stand-in intake (`--feedback-url`, which a packaged app's daemon
// gets from its build), so a report goes out on the route, to the site,
// which stores it (`feedback-received`) as the maintainers' intake would.
// Every other scenario has no address, as a source run has none.

import { Effect } from "effect";
import { HOST } from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

export const feedbackIntake: Scenario = {
  about: "a core with nothing added that can send feedback, to the fixture site's stand-in intake",
  shows: { feedback: true },
  daemon: () => ["--feedback-url", `http://${HOST}/feedback`],
  build: () => Effect.succeed({ refs: [] }),
};
