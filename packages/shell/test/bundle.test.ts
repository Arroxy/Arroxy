// The app's bundles as the packager takes them (package/bundle.ts), run on
// this Node: each part reports the version the build was given, which the
// updater reads from the package.

import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ensure, stop } from "@arroxy/client/node/connect";
import { apart } from "@arroxy/dev/apart";
import { reaped } from "@arroxy/dev/reaper";
import { bundle } from "../package/bundle.ts";
import { startDaemon } from "../src/daemon.ts";
import { lacking } from "../../../scripts/gate/carried.ts";
import { environmentForOwnHome } from "../../os/test/ownHome.ts";

const run = promisify(execFile);
let dir = "";
let app = "";
let released = "";
const REPORTING = { reportsUrl: "https://reports.test/c", feedbackUrl: "https://feedback.test/f" };
// Staged as `bundle.ts` stages by default, in `out/app` inside a checkout;
// `released` is staged with the addresses a release's build is given.
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-bundle-"));
  // The daemon a test starts here ends with this process however it ends.
  reaped(dir);
  const checkout = path.join(dir, "checkout");
  app = path.join(checkout, "out", "app");
  // Three folders above every bundled file, `dist/chunks/` included.
  for (const at of [checkout, path.join(checkout, "out")]) {
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "pnpm-workspace.yaml"), "");
  }
  released = path.join(checkout, "out", "release");
  // Imported though called apart: by its imports a test is known to rest on a file.
  const module = new URL("../package/bundle.ts", import.meta.url).href;
  await apart(module, bundle.name, app, "1.2.3");
  await apart(module, bundle.name, released, "1.2.3", REPORTING);
});
// Windows lets go of a stopped daemon's files, such as its log, a moment
// after its drain lets go of the folder.
afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 }));

// Bug: every bundle reported `0.0.0-next` whatever the package's version,
// so after an update the new app kept the old daemon as current and the
// core offered the same update forever.
it("the bundled command and daemon report the version the package is built as", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(app, "package.json"), "utf8")) as {
    version: string;
  };
  expect(pkg.version).toBe("1.2.3");
  const { stdout } = await run(process.execPath, [path.join(app, "dist", "cli.js"), "--version"]);
  expect(stdout.trim()).toBe("arroxy v1.2.3");
  // The bundled daemon, started as the app starts it.
  const data = path.join(dir, "data");
  const start = startDaemon({
    runtime: process.execPath,
    entry: path.join(app, "dist", "core.js"),
    home: path.join(dir, "home"),
  });
  try {
    const { hello } = await Effect.runPromise(ensure(data, "test", start));
    expect(hello.versions.app).toBe("1.2.3");
  } finally {
    await Effect.runPromise(Effect.ignore(stop(data, "test")));
  }
});

// The packaged app started its daemon with no `--reports-url`, so a
// release sent no usage reports, and nothing built the feedback address in.
// Read as the release gate reads a package, so a change to how the bundler
// writes them fails here rather than on a release.
it("the app's main process holds the report and feedback addresses its build was given, as the release gate reads them, and a build given none holds neither these nor Arroxy's own", () => {
  const main = (staged: string) => fs.readFileSync(path.join(staged, "dist", "main.js"), "utf8");
  const want = { reports: REPORTING.reportsUrl, feedback: REPORTING.feedbackUrl };
  expect(lacking(main(released), want)).toEqual([]);
  expect(lacking(main(app), want)).toEqual(["reports", "feedback"]);
  expect(main(app)).not.toMatch(/\b(stats|feedback)\.arroxy\.com|(reports|feedback)\.test/);
});

it("the staged app holds no dev scenario, no Scenarios menu and no Scenarios screen in its window, which only a checkout's app has", async () => {
  const { scenarios } = await import("@arroxy/dev/scenarios");
  // Names of more than one word, which no other text of the app says.
  const named = Object.keys(scenarios).filter((n) => n.includes("-"));
  expect(named.length).toBeGreaterThan(10);
  const files = fs
    .readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.(c?js|mjs|json|html)$/.test(f.name))
    .map((f) => path.join(f.parentPath, f.name));
  expect(files.map((f) => path.relative(app, f))).toContain(path.join("dist", "main.js"));
  const holding = files.filter((f) => {
    const text = fs.readFileSync(f, "latin1");
    return (
      // The menu; the window's Scenarios screen and the dev preload's global.
      ["Show all scenarios", "Starting the sheet", "arroxyDev"].some((m) => text.includes(m)) ||
      named.some((n) => text.includes(`"${n}"`))
    );
  });
  expect(holding.map((f) => path.relative(app, f))).toEqual([]);
});

// A package took itself for a checkout when unpacked under one, and
// sent its user to a dev daemon that isn't there.
it("the bundled command with no core running says to open the Arroxy app, wherever the package is", async () => {
  // This user's data folder, with no core, under a home of the test's own.
  const home = fs.mkdtempSync(path.join(dir, "user-"));
  const ended = await run(process.execPath, [path.join(app, "dist", "cli.js"), "task", "list"], {
    env: {
      ...environmentForOwnHome(),
      HOME: home,
      USERPROFILE: home,
      LOCALAPPDATA: path.join(home, "AppData", "Local"),
    },
  }).then(
    () => ({ code: 0, stderr: "" }),
    (e: { code: number; stderr: string }) => e,
  );
  expect(ended.code).toBe(4);
  expect(ended.stderr).toContain(
    "No Arroxy core is running.\nOpen the Arroxy app, then try again.",
  );
});

// An agent host keeps `arroxy mcp` running for days, while updates replace
// every file of the app: a file it loaded only later would be a newer
// build's, or gone.
it("the bundled arroxy mcp is one file that imports only Node's own modules, and keeps answering the host, its tool calls included, after every file of the app is gone", async () => {
  // Every import as the bundler writes it: a top-level `import` line, or
  // a dynamic import of a file it wrote, which has an extension (a
  // comment's type reference has none).
  const code = fs.readFileSync(path.join(app, "dist", "mcp.js"), "utf8");
  const imported = [
    ...code.matchAll(/^import\b[^;]*?["']([^"']+)["'];?$/gm),
    ...code.matchAll(/\bimport\(\s*["'](\.{1,2}\/[^"']+\.(?:m?js|cjs|json))["']/g),
  ].map((m) => m[1]!);
  expect(imported.filter((m) => !m.startsWith("node:"))).toEqual([]);
  const copy = fs.mkdtempSync(path.join(dir, "mcp-"));
  fs.cpSync(path.join(app, "dist"), path.join(copy, "dist"), { recursive: true });
  const data = fs.mkdtempSync(path.join(dir, "mcp-data-"));
  const adapter = spawn(process.execPath, [path.join(copy, "dist", "cli.js"), "mcp"], {
    env: { ...process.env, ARROXY_DATA: data },
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const lines = createInterface({ input: adapter.stdout });
    const answers = new Map<number, (m: { readonly result?: unknown }) => void>();
    lines.on("line", (l) => {
      const m = JSON.parse(l) as { readonly id?: number; readonly result?: unknown };
      if (m.id !== undefined) answers.get(m.id)?.(m);
    });
    const ask = (id: number, method: string, params: object = {}) => {
      const answered = new Promise<{ readonly result?: unknown }>((r) => answers.set(id, r));
      adapter.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      return answered;
    };
    await ask(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "host", version: "1" },
    });
    fs.rmSync(copy, { recursive: true, force: true });
    const listed = (await ask(2, "tools/list")).result as { readonly tools: ReadonlyArray<object> };
    const called = (
      await ask(3, "tools/call", { name: "find", arguments: { of: { _tag: "task", where: {} } } })
    ).result as {
      readonly isError: boolean;
      readonly structuredContent: { readonly code: string };
    };
    expect({
      tools: listed.tools.length,
      called: [called.isError, called.structuredContent.code],
    }).toEqual({ tools: 8, called: [true, "none_running"] });
  } finally {
    adapter.kill();
  }
});

// Explore loads its look from beside the main process's bundle; without it
// Google refuses the sign-in.
it("the bundle carries Explore's look extension beside the code that loads it, and every script it names", () => {
  const bundled = (dir: string): ReadonlyArray<string> =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory() ? bundled(path.join(dir, e.name)) : [path.join(dir, e.name)],
      );
  const loaders = bundled(path.join(app, "dist")).filter(
    (f) => f.endsWith(".js") && fs.readFileSync(f, "utf8").includes('new URL("./look"'),
  );
  expect(loaders).toHaveLength(1);
  const look = path.join(path.dirname(loaders[0]!), "look");
  const manifest = JSON.parse(fs.readFileSync(path.join(look, "manifest.json"), "utf8")) as {
    readonly content_scripts: ReadonlyArray<{ readonly js: ReadonlyArray<string> }>;
  };
  const scripts = manifest.content_scripts.flatMap((c) => c.js);
  expect(scripts.length).toBeGreaterThan(0);
  for (const js of scripts) expect(fs.existsSync(path.join(look, js)), js).toBe(true);
});

// The licence duty every package carries: Arroxy's own licence, and
// for each package of others' its bundles include, the licence and notice
// files that package ships, which MIT, BSD and Apache-2.0 require in every
// copy.  One package per way into a bundle: the core's code, the shell's,
// the renderer's, a stylesheet the renderer's imports pull in, and the ad
// blocker's preload, copied beside the code; among them licence texts not
// named LICENSE, a NOTICE beside a LICENSE, and the own licences of fonts
// and decoders a package carries from others.  And for code copied into
// Arroxy's own files, whose comments the bundles drop.
it("the staged app carries Arroxy's licence and, for each package its bundles include, that package's own licence text and where its source is, and the notice of each piece of code copied into its own", () => {
  expect(fs.readFileSync(path.join(app, "LICENSE.txt"), "utf8")).toMatch(
    /^\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3,/,
  );
  expect(JSON.parse(fs.readFileSync(path.join(app, "package.json"), "utf8")).license).toBe(
    "AGPL-3.0-or-later",
  );
  const notices = fs.readFileSync(path.join(app, "THIRD_PARTY_NOTICES.txt"), "utf8");
  // Each package as pnpm installed it: `node_modules` of the package that
  // depends on it, a link to its real folder.
  const here = path.join(import.meta.dirname, "..");
  const installed = (nodeModules: string, name: string, files = ["LICENSE"]) => {
    const dir = fs.realpathSync(path.join(nodeModules, name));
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return {
      dir,
      id: `${name}@${version}`,
      texts: files.map((f) => fs.readFileSync(path.join(dir, f), "utf8").trimEnd()),
    };
  };
  const adblocker = installed(path.join(here, "node_modules"), "@ghostery/adblocker-electron");
  for (const { id, texts } of [
    installed(path.join(here, "..", "core", "node_modules"), "@url-sanitize/firefox", [
      "LICENSE",
      "NOTICE",
    ]),
    installed(path.join(here, "node_modules"), "electron-updater"),
    installed(path.join(here, "..", "renderer", "node_modules"), "react"),
    installed(path.join(here, "..", "renderer", "node_modules"), "tailwind-merge", ["LICENSE.md"]),
    installed(path.join(here, "..", "renderer", "node_modules"), "tw-animate-css"),
    installed(path.join(here, "..", "renderer", "node_modules"), "pdfjs-dist", [
      "LICENSE",
      "cmaps/LICENSE",
      "standard_fonts/LICENSE_LIBERATION",
      "wasm/LICENSE_OPENJPEG",
    ]),
    installed(path.join(adblocker.dir, "..", ".."), "@ghostery/adblocker-electron-preload"),
  ]) {
    const entry = notices.split(/^={78}$/m).find((e) => e.trimStart().startsWith(`${id}\n`));
    expect({
      id,
      source: /\nSource: https:\/\/\S+\n/.test(entry ?? ""),
      texts: texts.map((text) => entry?.includes(text)),
    }).toEqual({ id, source: true, texts: texts.map(() => true) });
  }
  // MPL-2.0, which a copy must say where to get the source of: the ad
  // blocker's repository, as its package.json names it in git's SSH form.
  expect(notices).toMatch(
    /^@ghostery\/adblocker-electron-preload@.*\nLicence: MPL-2\.0\nSource: https:\/\/github\.com\/ghostery\/adblocker\n/m,
  );
  for (const author of [
    /2023\s+LobeHub/,
    /2015 konpa/,
    /2014 David Hoskins/,
    /2013, 2015 Inigo Quilez/,
  ]) {
    const entry = notices.split(/^={78}$/m).find((e) => author.test(e));
    expect(entry, String(author)).toMatch(/Permission is hereby granted[^]*IN THE\s+SOFTWARE\./);
  }
});
