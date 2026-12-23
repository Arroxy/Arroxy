// Whether a release's packages send usage reports and feedback where this
// repository's maintainers expect.  The source names neither address (a
// fork would send its users' to them), so a build whose environment lost
// one still succeeds, and its app is silent: only the packages show it.

import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { PRODUCT_NAME } from "../../packages/shell/src/identity.ts";
import type { PackageRow } from "./record.ts";

/** The addresses a release's app must hold, from the gate's config. */
export interface Carried {
  readonly reports: string;
  readonly feedback: string;
}

// The app's folder in each package `tar` can open, by the package's name:
// at least one per OS, whose other packages one build makes from the same
// unpacked app.  macOS's `tar` (bsdtar) opens all three; GNU's only the
// tar.gz.  It finds the archive NSIS's installer holds, but not the
// portable's, which starts too early in the file for it.
const APP_IN: Readonly<Record<string, (file: string) => string>> = {
  installer: () => "resources/app",
  zip: () => `${PRODUCT_NAME}.app/Contents/Resources/app`,
  "tar.gz": (file) => `${file.slice(0, -".tar.gz".length)}/resources/app`,
};

/**
 * Which of `want` an app whose main process's bundle is `main` doesn't send
 * to: the field the build wrote for each (`Reporting` in
 * packages/shell/src/reporting.ts) must hold that address, so two swapped
 * ones are both missing.
 */
export const lacking = (main: string, want: Carried): ReadonlyArray<keyof Carried> => {
  const text = main.replaceAll(/\s+/g, "");
  const fields = { reports: "reportsUrl", feedback: "feedbackUrl" } as const;
  return (["reports", "feedback"] as const).filter(
    (k) => !text.includes(`"${fields[k]}":${JSON.stringify(want[k])}`),
  );
};

/**
 * What keeps the release `packages` in `folder` from sending usage reports
 * and feedback to `want`: one sentence for each package whose app's main
 * process lacks an address or can't be read, and for each OS none of whose
 * packages can be opened.  None means every OS's app holds both; a release
 * of no packages is a problem.
 */
export const carriedProblems = (
  folder: string,
  packages: ReadonlyArray<PackageRow>,
  want: Carried,
): ReadonlyArray<string> => {
  if (packages.length === 0) return ["the build lists no package"];
  const opened = packages.filter((p) => APP_IN[p.name] !== undefined);
  const unopened = [...new Set(packages.map((p) => p.os))].filter(
    (os) => !opened.some((p) => p.os === os),
  );
  return [
    ...unopened.map((os) => `no ${os} package is one the gate can open`),
    ...opened.flatMap((p) => {
      // The bare name, from its folder: GNU's tar takes `C:` for a host.
      const inside = path.posix.join(APP_IN[p.name]!(p.file), "dist", "main.js");
      const out = spawnSync("tar", ["-xOf", p.file, inside], {
        cwd: folder,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
      });
      if (out.status !== 0 || out.stdout === "")
        return [`${p.file}: its ${inside} can't be read: ${(out.stderr ?? "").trim()}`];
      return lacking(out.stdout, want).map((k) => `${p.file} sends no ${k} to ${want[k]}`);
    }),
  ];
};
