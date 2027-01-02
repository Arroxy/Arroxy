// The words' tool.  The English words are written once, in each package's
// `locales/en.source.json` with a note beside every string
// (packages/client/src/catalogSource.ts); `build` writes the plain JSON the
// window and the client load, `locales/en.json`, from it.  A step of
// `check:static` runs `check`, so the two never disagree.
//
//   node scripts/i18n.ts build     write each package's en.json from its source, and take out
//                                  the translations a changed English text has left behind
//   node scripts/i18n.ts check [--release]
//                                  that each source can go to a translator, each en.json is its
//                                  build and each catalog holds only what it may; counts the
//                                  texts that wait for a translation, which --release refuses
//                                  (scripts/i18n/check.ts)
//
// The other commands make a language's translations with models (status,
// glossary, translate, review, finish, all; scripts/i18n/commands.ts): they
// print a plan and call nothing unless given --run, and run on the
// maintainer's machine only, never in CI.

import * as path from "node:path";
import { plainOf, type Source } from "../packages/client/src/catalogSource.ts";

/** The packages that hold English words, each with its `src/locales` folder. */
export const PACKAGES = ["client", "renderer", "core", "extension"] as const;

const root = path.join(import.meta.dirname, "..");
export const localesOf = (pkg: string, base = root) =>
  path.join(base, "packages", pkg, "src", "locales");

/** The JSON file a catalog is written as: two spaces, a final newline. */
export const jsonText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The plain `en.json` text a source builds. */
export const builtFrom = (source: Source) => jsonText(plainOf(source));

/** Runs a model command with the real clock, output and processes; the modules load afterwards, so they may import this file. */
const runModelCommand = async (argv: ReadonlyArray<string>) => {
  const { main } = await import("./i18n/commands.ts");
  const { spawn } = await import("node:child_process");
  process.exitCode = await main(argv, {
    base: root,
    env: process.env,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    say: (line) => console.log(line),
    spawn: (cmd, args, o) =>
      new Promise((done, fail) => {
        const child = spawn(cmd, [...args], {
          cwd: o.cwd,
          stdio: ["pipe", "pipe", "pipe"],
          timeout: 30 * 60_000,
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (b) => (stdout += b));
        child.stderr.on("data", (b) => (stderr += b));
        child.on("error", fail);
        child.on("close", (code) => done({ code: code ?? 1, stdout, stderr }));
        child.stdin.on("error", () => {});
        child.stdin.end(o.input);
      }),
  });
};

/** Runs `check`; the exit code.  An argument it doesn't know is refused, so a mistyped `--release` never passes as a plain check. */
const runCheck = async (args: ReadonlyArray<string>): Promise<number> => {
  if (args.some((a) => a !== "--release")) {
    console.error("usage: pnpm i18n check [--release]");
    return 2;
  }
  const { checkAll, releaseProblems } = await import("./i18n/check.ts");
  const checked = checkAll(root);
  const found = [...checked.refused, ...(args.length > 0 ? releaseProblems(checked) : [])];
  if (found.length > 0) {
    console.error(found.slice(0, 30).join("\n"));
    if (found.length > 30) console.error(`… and ${found.length - 30} more`);
    return 1;
  }
  if (checked.waiting.size > 0)
    console.log(
      `Texts that wait for their translation, which only a release needs: ${[...checked.waiting].map(([lang, keys]) => `${lang} ${keys.length}`).join(", ")}`,
    );
  return 0;
};

const runBuild = async () => {
  const { buildAll } = await import("./i18n/check.ts");
  buildAll(root);
};

// Never awaited here: the modules these load import this file, so they wait
// for its body to end.
if (process.argv[1] === import.meta.filename) {
  const command = process.argv[2];
  if (command === "build") {
    void runBuild();
  } else if (command === "check") {
    void runCheck(process.argv.slice(3)).then((code) => (process.exitCode = code));
  } else {
    void runModelCommand(process.argv.slice(2));
  }
}
