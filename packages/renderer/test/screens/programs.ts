// The dev daemon and the fixture site as one bundle each, which every journey
// starts in place of their sources (`Programs`, @arroxy/dev).  A journey
// starts both: from the sources each process finds, reads and strips the
// types of about three hundred modules before it listens (0.43 s of CPU on a
// Mac, several seconds on a loaded Windows runner), and four files' journeys
// at a time made that the largest part of the project's time.  A bundle is one
// file, and Node's compile cache keeps what it compiled for the next start.
//
// Each bundle is named by its content and kept, so a run whose sources didn't
// change builds nothing, a run beside it never sees a file change, and a run
// whose did leaves the old ones to the next run's sweep.  The folder is three
// below the checkout's root, where the sources' own `checkout` (@arroxy/os)
// finds it.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { Programs } from "@arroxy/dev/scenarios";

const checkout = fileURLToPath(new URL("../../../../", import.meta.url));
const folder = path.join(checkout, "node_modules", ".cache", "dev-programs");

// A bundle of another version stays this long, for a run that started with it.
const KEEP_MS = 60 * 60 * 1000;

/** `entry` and everything it imports, as one module, its code. */
async function bundled(entry: string): Promise<string> {
  const built = await build({
    configFile: false,
    root: checkout,
    logLevel: "silent",
    ssr: { noExternal: true },
    build: {
      ssr: entry,
      write: false,
      minify: false,
      rollupOptions: { output: { format: "esm", codeSplitting: false } },
    },
  });
  const outputs = (Array.isArray(built) ? built : [built]).flatMap((b) =>
    "output" in b ? b.output : [],
  );
  const chunk = outputs.find((o) => o.type === "chunk");
  if (chunk?.type !== "chunk") throw new Error(`Bundling ${entry} made no module`);
  return chunk.code;
}

/** Writes `code` to the file its content names, unless it is there, and returns the file. */
function kept(name: string, code: string): string {
  const file = path.join(
    folder,
    `${name}-${createHash("sha256").update(code).digest("hex").slice(0, 16)}.mjs`,
  );
  try {
    statSync(file);
  } catch {
    // Whole or not at all, for a run that starts as this one writes.
    const temp = `${file}.${process.pid}`;
    writeFileSync(temp, code);
    renameSync(temp, file);
  }
  return file;
}

/** Bundles the dev daemon and the fixture site, and sweeps the folder of bundles of other versions. */
export async function bundlePrograms(): Promise<Programs> {
  mkdirSync(folder, { recursive: true });
  const [daemon, site] = await Promise.all([
    bundled(path.join(checkout, "packages/core/src/main.ts")),
    bundled(path.join(checkout, "packages/dev/src/siteMain.ts")),
  ]);
  const programs = { daemon: kept("daemon", daemon), site: kept("site", site) };
  const now = Date.now();
  for (const f of readdirSync(folder)) {
    const file = path.join(folder, f);
    if (file === programs.daemon || file === programs.site) continue;
    try {
      if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
    } catch {
      // Gone already: another run's sweep.
    }
  }
  return programs;
}
