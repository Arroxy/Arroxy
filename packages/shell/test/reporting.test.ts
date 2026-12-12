// Only a release's app names the report and feedback addresses
// to its core, so no dev, test, source or unpublished build's core can send
// a report or feedback to Arroxy.

import { expect, it } from "vitest";
import { RELEASE_FEED, reportingFor } from "../package/config.ts";
import { builtReporting, reportingArgs } from "../src/reporting.ts";

it("a core is started with the addresses its build has, never a channel, and a build without any starts a core with none", () => {
  expect(
    reportingArgs({ reportsUrl: "https://reports.test/c", feedbackUrl: "https://feedback.test/f" }),
  ).toEqual([
    "--reports-url",
    "https://reports.test/c",
    "--feedback-url",
    "https://feedback.test/f",
  ]);
  // A build with no collector names the feedback address alone.
  expect(reportingArgs({ feedbackUrl: "https://feedback.test/f" })).toEqual([
    "--feedback-url",
    "https://feedback.test/f",
  ]);
  expect(reportingArgs(undefined)).toEqual([]);
});

// The maintainer's choices: the stats collector's route for usage reports
// and the feedback intake's own host.
it("a release that names the shipping feed starts its core with Arroxy's reports and feedback addresses", () => {
  expect(reportingArgs(reportingFor(true, RELEASE_FEED))).toEqual([
    "--reports-url",
    "https://stats.arroxy.com/collect",
    "--feedback-url",
    "https://feedback.arroxy.com/api/feedback",
  ]);
});

it.each([
  ["a release that names the shipping feed carries addresses", true, RELEASE_FEED, true],
  ["a release a dry run points at a test feed carries none", true, "https://feed.test/", false],
  ["a plain build that names the shipping feed carries none", false, RELEASE_FEED, false],
] as const)("%s", (_, release, feed, carries) => {
  expect(reportingFor(release, feed) !== undefined).toBe(carries);
});

it("an app run from source, which no build defined the addresses for, has none", () => {
  expect(builtReporting).toBeUndefined();
});
