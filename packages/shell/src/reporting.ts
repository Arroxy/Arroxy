// Where a release's app tells its core to send what leaves the machine on
// Arroxy's own initiative: usage reports and feedback.

/**
 * The addresses a release's package is built with; a release without a
 * collector chosen has no `reportsUrl`.
 */
export interface Reporting {
  readonly reportsUrl?: string;
  readonly feedbackUrl: string;
}

// Defined by the build of a release's package (packages/shell/package/bundle.ts);
// code run from source and every other package leave it out.
declare const __ARROXY_REPORTING__: Reporting | undefined;

/** The addresses this app was built with: none for a dev, test or unpublished build. */
export const builtReporting: Reporting | undefined =
  typeof __ARROXY_REPORTING__ === "object" ? __ARROXY_REPORTING__ : undefined;

/**
 * The core's arguments that name those addresses.  A core given none, as a
 * dev, test or source core is, sends no report and has no feedback, so no
 * environment variable or default address makes a test or a developer's
 * core reach Arroxy's collector.  No `--channel`: the core takes the
 * channel from the package it runs from.
 */
export const reportingArgs = (r: Reporting | undefined): ReadonlyArray<string> =>
  r === undefined
    ? []
    : [
        ...(r.reportsUrl === undefined ? [] : ["--reports-url", r.reportsUrl]),
        "--feedback-url",
        r.feedbackUrl,
      ];
