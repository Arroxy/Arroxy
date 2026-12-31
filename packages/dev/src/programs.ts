// The programs tests start as processes of their own (the daemon, the command
// line and the fixture site) as one bundle each, which a test starts in place
// of their sources (testPrograms.ts).  From the sources each process finds, reads
// and strips the types of about three hundred modules before it listens: 2.0 s
// on a Linux VM where the bundle takes 0.5 s, and more on a loaded Windows
// runner.  scripts/dev.test.ts still starts the sources, as `pnpm dev` does.
//
// Each bundle is named by its content and kept, so a run whose sources didn't
// change writes nothing, a run beside it never sees a file change, and a run
// whose did leaves the old ones to the next run's sweep.  The folder is three
// below the checkout's root, where the sources' own `checkout` (logged.ts)
// finds it.
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { build } from "vite";
import { checkout } from "./logged.ts";
import type { TestPrograms } from "./testPrograms.ts";

const folder = path.join(checkout, "node_modules", ".cache", "dev-programs");

// A bundle of another version stays this long after the last run that took it
// started, since that run still starts it.
const KEEP_MS = 60 * 60 * 1000;

/** `entry` of the checkout `root` and everything it imports, as one module, its code. */
export async function bundled(entry: string, root = checkout): Promise<string> {
  const built = await build({
    configFile: false,
    root,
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
  const now = new Date();
  try {
    // Its time says when a run last took it, which the sweep goes by.
    utimesSync(file, now, now);
  } catch {
    // Whole or not at all, for a run that starts as this one writes.
    const temp = `${file}.${process.pid}`;
    writeFileSync(temp, code);
    renameSync(temp, file);
  }
  return file;
}

/** Bundles the programs, and sweeps the folder of bundles of other versions. */
export async function bundlePrograms(): Promise<TestPrograms> {
  mkdirSync(folder, { recursive: true });
  const [daemon, cli, site] = await Promise.all([
    bundled(path.join(checkout, "packages/core/src/main.ts")),
    bundled(path.join(checkout, "packages/cli/src/main.ts")),
    bundled(path.join(checkout, "packages/dev/src/siteMain.ts")),
  ]);
  const programs = {
    daemon: kept("daemon", daemon),
    cli: kept("cli", cli),
    site: kept("site", site),
  };
  const current = new Set<string>(Object.values(programs));
  const now = Date.now();
  for (const f of readdirSync(folder)) {
    const file = path.join(folder, f);
    if (current.has(file)) continue;
    try {
      if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
    } catch {
      // Gone already: another run's sweep.
    }
  }
  return programs;
}
