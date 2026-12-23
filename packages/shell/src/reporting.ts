// Where a release's app tells its core to send what leaves the machine on
// Arroxy's own initiative: usage reports and feedback.

/**
 * The addresses a package is built with, each only when its build was given
 * it (`reportingFor` in packages/shell/package/config.ts).
 */
export interface Reporting {
  readonly reportsUrl?: string;
  readonly feedbackUrl?: string;
}

// Defined by a package's build (packages/shell/package/bundle.ts); code run
// from source has none.
declare const __ARROXY_REPORTING__: Reporting | undefined;

/** The addresses this app was built with: none for a dev, test or unpublished build, or a fork's. */
export const builtReporting: Reporting =
  typeof __ARROXY_REPORTING__ === "object" ? __ARROXY_REPORTING__ : {};

/**
 * The core's arguments that name those addresses.  A core given none, as a
 * dev, test or source core is, sends no report and has no feedback, so no
 * environment variable or default address makes a test or a developer's
 * core reach Arroxy's collector.  No `--channel`: the core takes the
 * channel from the package it runs from.
 */
export const reportingArgs = (r: Reporting): ReadonlyArray<string> => [
  ...(r.reportsUrl === undefined ? [] : ["--reports-url", r.reportsUrl]),
  ...(r.feedbackUrl === undefined ? [] : ["--feedback-url", r.feedbackUrl]),
];
