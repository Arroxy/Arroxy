// Which build's app names report and feedback addresses to its core, and
// that they come from the build's environment alone, so neither a dev,
// test or dry-run build nor a fork's sends anything to Arroxy's makers.

import { expect, it } from "vitest";
import { RELEASE_FEED, reportingFor, UNPUBLISHED_FEED } from "../package/config.ts";
import { reportingArgs } from "../src/reporting.ts";

const GIVEN = {
  ARROXY_REPORTS_URL: "https://reports.test/c",
  ARROXY_FEEDBACK_URL: "https://feedback.test/f",
};
const REPORTS = ["--reports-url", "https://reports.test/c"];
const FEEDBACK = ["--feedback-url", "https://feedback.test/f"];

it.each([
  ["both addresses", GIVEN, [...REPORTS, ...FEEDBACK]],
  // GitHub gives a variable the repository doesn't have as an empty one.
  ["only the reports'", { ...GIVEN, ARROXY_FEEDBACK_URL: "" }, REPORTS],
  ["only feedback's", { ...GIVEN, ARROXY_REPORTS_URL: "" }, FEEDBACK],
  ["neither, as a fork's", {}, []],
])("a release given %s starts its core with exactly those, never a channel", (_, env, args) => {
  expect(reportingArgs(reportingFor(true, RELEASE_FEED, env))).toEqual(args);
});

it("only a release that names the shipping feed takes the addresses in its environment", () => {
  expect(reportingFor(false, RELEASE_FEED, GIVEN)).toEqual({});
  expect(reportingFor(true, UNPUBLISHED_FEED, GIVEN)).toEqual({});
});

it("a release given an address that isn't https fails, naming the variable, rather than ship an app that can't send", () => {
  for (const bad of ["reports.test/c", "http://reports.test/c"])
    expect(() => reportingFor(true, RELEASE_FEED, { ...GIVEN, ARROXY_REPORTS_URL: bad })).toThrow(
      /ARROXY_REPORTS_URL isn't an https address/,
    );
});
