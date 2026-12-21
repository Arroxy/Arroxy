// A core that offers feedback: it starts with the address of the fixture
// site's stand-in intake (`--feedback-url`, which a packaged app's daemon
// gets from its build), so a report goes out on the route, to the site,
// which stores it (`feedback-received`) as the maintainers' intake would.
// Most other scenarios have no address, as a source run has none; those
// that ask for a missing language have this one, where its votes go.

import { Effect } from "effect";
import { HOST } from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

/** The flag that gives a scenario's daemon the fixture site's stand-in intake. */
export const intake = ["--feedback-url", `http://${HOST}/feedback`];

export const feedbackIntake: Scenario = {
  about: "a core with nothing added that can send feedback, to the fixture site's stand-in intake",
  shows: { feedback: true },
  daemon: () => intake,
  build: () => Effect.succeed({ refs: [] }),
};
