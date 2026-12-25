// Whether a run starts the tests that open Arroxy's real window.  Each run
// here is vitest's own, on vitest.config.ts and a folder of stand-ins, which
// have the real tests' names and only record that they ran.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

const checkout = path.join(import.meta.dirname, "..");
// In the checkout, so the stand-ins find vitest, in a folder git ignores.
const root = path.join(checkout, ".stryker-tmp", `app-window-${process.pid}`);

const PLAIN = "packages/shell/test/plain.test.ts";
const SHELL = "packages/shell/test/app.journey.test.ts";
const PACKAGED = "packages/shell/test/packaged.package.test.ts";
const JOURNEY = "packages/journey/test/journey.package.test.ts";
const OPEN = [JOURNEY, SHELL, PACKAGED];
const BUILD = "packages/shell/test/journey.setup.ts";

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const mark = (file: string) =>
  `require("node:fs").appendFileSync(process.env.RAN, ${JSON.stringify(`${file}\n`)})`;
const required = `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n`;

beforeAll(() => {
  // The checkout's module that `spec` names, as it reads on `ON`, whatever
  // this machine is.
  const onIt = (spec: string) =>
    `const here = process.platform;
Object.defineProperty(process, "platform", { value: process.env.ON });
const real = await import(${JSON.stringify(spec)});
Object.defineProperty(process, "platform", { value: here });
`;
  const rule = "../../../../../scripts/app-window.ts";
  for (const file of [PLAIN, ...OPEN])
    write(
      file,
      `${required}import { it } from "vitest";
${file === PLAIN ? "" : `${onIt(rule)}real.opensWindow(import.meta.filename);\n`}it("ran", () => { ${mark(file)}; });
`,
    );
  write(BUILD, `${required}export default () => { ${mark(BUILD)}; };\n`);
  write("scripts/heavy.setup.ts", "export default () => {};\n");
  write("packages/dev/test/programs.setup.ts", "export default () => {};\n");
  write(
    "vitest.config.ts",
    `${onIt(pathToFileURL(path.join(checkout, "vitest.config.ts")).href)}export default real.default;\n`,
  );
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

let runs = 0;
/** One `vitest run`: whether it passed, what ran, and each line that says what didn't. */
const run = async (
  on: "darwin" | "linux" | "win32",
  env: Readonly<Record<string, string>>,
  ...args: ReadonlyArray<string>
) => {
  const ran = path.join(root, `ran-${++runs}`);
  fs.writeFileSync(ran, "");
  const inherited = { ...process.env };
  for (const name of ["CI", "GITHUB_ACTIONS", "FORGEJO_ACTIONS", "ARROXY_APP_TESTS_HERE"])
    delete inherited[name];
  const child = spawn(
    process.execPath,
    [path.join(checkout, "node_modules/vitest/vitest.mjs"), "run", "--reporter=default", ...args],
    { cwd: root, env: { ...inherited, ...env, ON: on, RAN: ran, NO_COLOR: "1" } },
  );
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (text: string) => (output += text));
  const code = await new Promise((resolve) => child.once("close", resolve));
  return {
    passed: code === 0,
    ran: fs.readFileSync(ran, "utf8").split("\n").filter(Boolean).sort(),
    said: output.split("\n").filter((line) => line.includes("Not run: ")),
    output,
  };
};

const all = [PLAIN, ...OPEN, BUILD].sort();

it("a run on a person's Mac, one with CI=true set by hand too, leaves out the tests that open Arroxy's window, runs the rest, and says once which it left out, why and how to run them", async () => {
  const [everything, plainOutput, folder] = await Promise.all([
    run("darwin", {}),
    run("darwin", { CI: "true" }),
    run("darwin", {}, "packages/shell/test"),
  ]);
  for (const [r, left] of [
    [everything, OPEN],
    [plainOutput, OPEN],
    [folder, [SHELL, PACKAGED]],
  ] as const) {
    expect(r, r.output).toMatchObject({ passed: true, ran: [PLAIN] });
    expect(r.said).toEqual([
      `Not run: ${left.join(", ")}. They open Arroxy's window again and again on this Mac's screen. To run them here anyway, set ARROXY_APP_TESTS_HERE=1.`,
    ]);
  }
});

it("a run on a person's Mac of nothing but a test that opens Arroxy's window fails and says why, even one told to pass with no tests", async () => {
  const each = await Promise.all([
    run("darwin", {}, SHELL),
    run("darwin", {}, PACKAGED),
    run("darwin", {}, "--project", "shell journeys", "--passWithNoTests"),
  ]);
  for (const r of each) {
    expect(r, r.output).toMatchObject({ passed: false, ran: [] });
    expect(r.said).toEqual([expect.stringMatching(/^Not run: .*set ARROXY_APP_TESTS_HERE=1\.$/)]);
  }
});

// Bug: Vitest looks for its config only in the folder it starts in, so a run
// started in a package's folder had none and ran them.
it("a run on a person's Mac started in a package's folder, where Vitest finds no config, runs none of the tests that open Arroxy's window, fails and says why", async () => {
  const r = await run("darwin", {}, "--root", path.join(root, "packages/shell"));
  expect(r, r.output).toMatchObject({ passed: false, ran: [PLAIN] });
  for (const file of [SHELL, PACKAGED])
    expect(r.output).toMatch(
      new RegExp(`Not run: \\S*${path.basename(file)}\\. .*set ARROXY_APP_TESTS_HERE=1\\.`),
    );
  // The stand-ins ask before their tests, and so does every file they stand for.
  const real = fs
    .globSync(
      ["packages/*/test/**/*.package.test.ts", "packages/shell/test/**/*.journey.test.ts"],
      {
        cwd: checkout,
      },
    )
    .map((f) => f.replaceAll("\\", "/"));
  expect(real).toEqual(expect.arrayContaining(OPEN));
  for (const file of real)
    expect(fs.readFileSync(path.join(checkout, file), "utf8"), file).toContain(
      "\nopensWindow(import.meta.filename);\n",
    );
});

it("CI's macOS runs, a Mac where whoever runs them asks for them, Linux and Windows run the tests that open Arroxy's window", async () => {
  const each = await Promise.all([
    run("darwin", { CI: "true", GITHUB_ACTIONS: "true" }),
    run("darwin", { CI: "true", FORGEJO_ACTIONS: "true" }),
    run("darwin", { ARROXY_APP_TESTS_HERE: "1" }),
    run("linux", {}),
    run("win32", {}),
  ]);
  for (const r of each) expect(r, r.output).toMatchObject({ passed: true, ran: all, said: [] });
});
