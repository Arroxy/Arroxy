// Packs what makes a release's queues with work in flight (makeInFlight.ts) for
// a machine that has Node and no checkout, as a Windows test machine: that
// release's core and the script that drives it, a file each.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { checkout } from "./logged.ts";
import type { Core } from "./makeInFlight.ts";
import { bundled } from "./programs.ts";

/**
 * Packs `version`'s core, whose checkout is `root`, into the new folder `into`,
 * and answers the script to run there: `node <script> <folder for the queues>`.
 */
export const packInFlight = async (
  version: string,
  root: string,
  core: Pick<Core, "commit" | "migrations" | "command">,
  into: string,
): Promise<string> => {
  // As deep below `into` as the bundles are below a checkout (programs.ts).
  const at = path.join("node_modules", ".cache", "dev-programs");
  fs.mkdirSync(path.join(into, at), { recursive: true });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-pack-"));
  try {
    const from = (p: string) => JSON.stringify(p.replaceAll("\\", "/"));
    const entry = path.join(temp, "make.ts");
    fs.writeFileSync(
      entry,
      `import * as path from "node:path";
import { makeInFlight } from ${from(path.join(checkout, "packages/dev/src/makeInFlight.ts"))};
import { connect, stop } from ${from(path.join(root, "packages/client/src/node/connect.ts"))};
const core = { ...${JSON.stringify(core)}, connect, stop, program: path.join(import.meta.dirname, "daemon.mjs") };
const into = path.resolve(process.argv[2] ?? "in-flight");
for (const how of ["quit", "killed"])
  console.log(await makeInFlight(${JSON.stringify(version)}, core, how, into));
process.exit(0);
`,
    );
    fs.writeFileSync(path.join(into, at, "make.mjs"), await bundled(entry));
    fs.writeFileSync(
      path.join(into, at, "daemon.mjs"),
      await bundled(path.join(root, "packages/core/src/main.ts"), root),
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return path.join(at, "make.mjs");
};
