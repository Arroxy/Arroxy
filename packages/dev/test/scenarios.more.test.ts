// The scenarios `scenarios.test.ts` doesn't reach, a file of its own so that the two
// can run on separate workers (`scenarios.shared.ts`).

import { it } from "vitest";
import { reaches, scenarioRun, scenariosOfPart } from "./scenarios.shared.ts";

const { folder } = scenarioRun();

// oxlint-disable-next-line vitest/expect-expect -- the expects are in `reaches`, shared by the scenario files
it.each(scenariosOfPart(1))(
  "%s reaches its state and leaves its daemon and fixture site up",
  reaches(folder),
);
