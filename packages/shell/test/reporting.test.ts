// Only a release's app names the report and feedback addresses
// to its core, so no dev, test, source or unpublished build's core can send
// a report or feedback to Arroxy.

import { expect, it } from "vitest";
import { reportingArgs } from "../src/reporting.ts";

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
