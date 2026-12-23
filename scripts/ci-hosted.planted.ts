// Two tests that must fail, which a run of .github/workflows/check.yml asked
// to plant failures copies in as a test file: one shows that a failing test
// turns the run red, the other, going round the fixture site's deny proxy as
// a leaking test would, that nothing gets out (scripts/ci-hosted.sh).

import { expect, it } from "vitest";

it("planted: fails", () => {
  expect("a planted failure").toBe("a pass");
});

it("planted: reaches github.com", async () => {
  // Rejects while the network is cut off; an answer would pass the test.
  expect((await fetch("https://github.com/robots.txt")).status).toBe(200);
});
