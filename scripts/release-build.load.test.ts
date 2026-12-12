import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

// The release workflows' sums and feed jobs, the build job's tools step
// and Forgejo's draft job run release-build.ts on a runner that installed
// no packages.  A resolve hook refuses every
// import that isn't Node's own or a file, as a runner with no
// node_modules would.
it("starts its steps on a runner that installed no packages", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy no install "));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
  const hook = path.join(folder, "hook.mjs");
  fs.writeFileSync(
    hook,
    `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (!/^(node:|\\.|\\/|file:)/.test(specifier)) throw new Error("needs the install: " + specifier);
    return next(specifier, context);
  },
});
`,
  );
  const run = spawnSync(
    process.execPath,
    ["--import", pathToFileURL(hook).href, "scripts/release-build.ts"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  expect(run.stderr).toMatch(/^usage: release-build\.ts draft/);
  expect(run.status).toBe(2);
});
