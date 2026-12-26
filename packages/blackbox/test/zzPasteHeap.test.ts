// A trial, not for keeping: what fills the core's memory while a long paste's quality is changed again and again.
import { execFile } from "node:child_process";
import * as path from "node:path";
import { expect, it } from "vitest";
const run = (n: number, env: Record<string, string>) =>
  new Promise<string>((ok) =>
    execFile(process.execPath, ["--no-warnings", path.join(import.meta.dirname, "zzPasteHeap.ts"), String(n)], { env: { ...process.env, ...env }, maxBuffer: 1e8 }, (_e, out, err) => ok(out + err)),
  );
for (const [name, n, env] of [
  ["twenty links", 20, { ROUNDS: "2" }],
  ["as the window does", 5000, {}],
  ["no plans", 5000, { NOPLAN: "1", LIMIT: "150000" }],
  ["no watches", 5000, { NOWATCH: "1", LIMIT: "150000" }],
] as const)
  it(name, async () => {
    const said = await run(n, env);
    console.log(`== ${name}\n${said}`);
    expect(said).toContain("THE CORE");
  }, 260_000);
