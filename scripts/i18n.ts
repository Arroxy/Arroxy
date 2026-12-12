// The words' tool.  The English words are written once, in each package's
// `locales/en.source.json` with a note beside every string
// (packages/client/src/catalogSource.ts); `build` writes the plain JSON the
// window and the client load, `locales/en.json`, from it.  A step of
// `check:static` runs `check`, so the two never disagree.
//
//   node scripts/i18n.ts build     write each package's en.json from its source
//   node scripts/i18n.ts check     that each source can go to a translator and each en.json is its build
//
// The other commands make a language's translations with models (status,
// glossary, translate, review, finish, all; scripts/i18n/commands.ts): they
// print a plan and call nothing unless given --run, and run on the
// maintainer's machine only, never in CI.

import * as fs from "node:fs";
import * as path from "node:path";
import { entries, type Catalog } from "../packages/client/src/catalogCheck.ts";
import { leaves, plainOf, problemsOf, type Source } from "../packages/client/src/catalogSource.ts";
import { answers } from "./i18n/hash.ts";

/** The packages that hold English words, each with its `src/locales` folder. */
export const PACKAGES = ["client", "renderer", "core"] as const;

const root = path.join(import.meta.dirname, "..");
export const localesOf = (pkg: string, base = root) =>
  path.join(base, "packages", pkg, "src", "locales");

/** The JSON file a catalog is written as: two spaces, a final newline. */
export const jsonText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The plain `en.json` text a source builds. */
export const builtFrom = (source: Source) => jsonText(plainOf(source));

const readSource = (folder: string) =>
  JSON.parse(fs.readFileSync(path.join(folder, "en.source.json"), "utf8")) as Source;

/**
 * The translation files of `pkg` that hold a string no passed review backs
 * for its current English, per `i18n/state/<lang>.json`: words that answer
 * English as it was, which a translation run would drop, or a translation
 * that is not recorded as passed, which no catalog may ship (a translation
 * waits for its review in the state).  A changed note alone leaves a passed
 * string current (scripts/i18n/hash.ts).  A glossary edit is not seen here:
 * its run sends again the strings that use the edited term while the passed
 * ones stay shipped (scripts/i18n/state.ts).
 */
const staleWords = (pkg: string, source: Source, base: string): ReadonlyArray<string> => {
  const folder = localesOf(pkg, base);
  const english = new Map(leaves(source).map((l) => [l.path, l.leaf]));
  return fs
    .readdirSync(folder)
    .filter((f) => f.endsWith(".json") && !f.includes(".source.") && f !== "en.json")
    .flatMap((file) => {
      const lang = file.replace(/\.json$/, "");
      const stateFile = path.join(base, "i18n", "state", `${lang}.json`);
      const recorded = fs.existsSync(stateFile)
        ? (JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<
            string,
            Record<string, { hash: string; meaning?: string; review?: "ok" }>
          >)
        : {};
      const words = JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")) as Catalog;
      const keys = entries(words)
        .map((e) => e.path)
        .filter((k) => english.has(k));
      const stale = keys.filter((k) => !answers(recorded[pkg]?.[k], english.get(k)!));
      const unpassed = keys.filter(
        (k) => !stale.includes(k) && recorded[pkg]?.[k]?.review !== "ok",
      );
      const list = (ks: ReadonlyArray<string>) =>
        `${ks.slice(0, 5).join(", ")}${ks.length > 5 ? ", …" : ""}`;
      return [
        ...(stale.length === 0
          ? []
          : [
              `${pkg}/${file}: ${stale.length} strings have no record for their current English in i18n/state/${lang}.json (${list(stale)}): run pnpm i18n translate ${lang}`,
            ]),
        ...(unpassed.length === 0
          ? []
          : [
              `${pkg}/${file}: ${unpassed.length} strings hold a translation no review passed, in i18n/state/${lang}.json (${list(unpassed)}): run pnpm i18n finish ${lang} --run, which takes them out of the catalog until one does`,
            ]),
      ];
    });
};

/** The strings `i18n/strict.json` lists for `pkg` that English no longer has, so a renamed key can't quietly stop being strict. */
const strictProblems = (pkg: string, source: Source, base: string): ReadonlyArray<string> => {
  const file = path.join(base, "i18n", "strict.json");
  if (!fs.existsSync(file)) return [];
  const known = new Set(leaves(source).map((l) => l.path));
  return (JSON.parse(fs.readFileSync(file, "utf8")) as Array<string>)
    .filter((k) => k.startsWith(`${pkg}:`) && !known.has(k.slice(pkg.length + 1)))
    .map((k) => `i18n/strict.json: ${k} is no string of ${pkg}/en.source.json`);
};

/** What is wrong in `base`'s packages: a source a translator can't use, an `en.json` that isn't its source's build, or translations of English that has changed. */
export const checkAll = (base = root): ReadonlyArray<string> =>
  PACKAGES.flatMap((pkg) => {
    const folder = localesOf(pkg, base);
    const source = readSource(folder);
    const problems = problemsOf(source).map((p) => `${pkg}/en.source.json: ${p}`);
    const built = fs.readFileSync(path.join(folder, "en.json"), "utf8");
    const stale = staleWords(pkg, source, base);
    const strict = strictProblems(pkg, source, base);
    return built === builtFrom(source)
      ? [...problems, ...strict, ...stale]
      : [
          ...problems,
          `${pkg}/en.json is not the build of en.source.json: run pnpm i18n build`,
          ...strict,
          ...stale,
        ];
  });

/** Writes each package's `en.json` from its source. */
export const buildAll = (base = root) => {
  for (const pkg of PACKAGES) {
    const folder = localesOf(pkg, base);
    fs.writeFileSync(path.join(folder, "en.json"), builtFrom(readSource(folder)));
  }
};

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

if (process.argv[1] === import.meta.filename) {
  const command = process.argv[2];
  if (command === "build") {
    buildAll();
  } else if (command === "check") {
    const found = checkAll();
    if (found.length) {
      console.error(found.slice(0, 30).join("\n"));
      if (found.length > 30) console.error(`… and ${found.length - 30} more`);
      process.exit(1);
    }
  } else {
    void runModelCommand(process.argv.slice(2));
  }
}
