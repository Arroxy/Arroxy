// Builds the engines for texts (packages/engine-tinyasr, engine-tinytranslate)
// from their pinned commits: each engine's program for every system, its
// source, its models' files, and a list of them.  It publishes nothing.
//
//   node scripts/engines/build.ts --out <folder> [--engine <name>] [--print-hash]
//
// An engine's program is Arroxy's script (the engine's `src/program.ts` and
// engine's) beside the author's WebAssembly file, compiled here.  Both are the
// same on every system, so one archive serves them all, as `bgutils`' does,
// and it runs on Arroxy's own Node: no file in it is a program Windows judges.
// The compiled file must have the pinned SHA-256; `--print-hash` says what
// it has instead, for a new pin made in two runs that agree.
//
// The models are the author's own files, as the pinned commit holds them,
// each checked against its pinned size and SHA-256.  `needs` in pins.json says which a
// language takes (packages/engine/src/modelFiles.ts).
//
// It compiles others' code, so it runs on a Linux CI runner or in the sandbox,
// never on a developer's own computer.  It needs git, tar and rustup.
//
// `--out` then holds `<engine>-<version>.tar.br`, `<engine>-<version>-source.tar`,
// `models/<engine>/` and engines.json, which lists them all as
// `Engines` says.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import type { ModelNeeds } from "../../packages/engine/src/modelFiles.ts";
import { packTar, packTarBr } from "../../packages/manifest/src/tar.ts";

interface Checked {
  readonly size: number; // bytes
  readonly sha256: string; // lowercase hex
}
interface Pin {
  readonly version: string; // the pinned commit's day, then Arroxy's own revision
  readonly repository: string;
  readonly commit: string;
  readonly rust: string;
  readonly wasm: string; // SHA-256 of the file it compiles to
  readonly licence: string; // of the program's archive, SPDX
  readonly needs: ModelNeeds;
  readonly models: { readonly [file: string]: Checked };
}
export interface Engines {
  readonly [engine: string]: {
    readonly version: string;
    readonly licence: string;
    // `files`: what `TextTools.program` takes, as paths in the unpacked archive.
    readonly program: Checked & {
      readonly archive: string;
      readonly files: { readonly program: string; readonly wasm: string };
    };
    readonly source: Checked & { readonly archive: string };
    readonly needs: ModelNeeds;
    readonly models: { readonly [file: string]: Checked };
  };
}

const root = path.resolve(import.meta.dirname, "../..");
const run = (
  cwd: string,
  env: NodeJS.ProcessEnv,
  command: string,
  ...args: ReadonlyArray<string>
) => execFileSync(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", 2, 2] });
const checkedOf = (file: string): Checked => {
  const bytes = fs.readFileSync(file);
  return { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
};

// One thread, and the relaxed SIMD every Node of Arroxy's has: the author's
// `-relaxed` file.  No path of this machine gets into it, so it is the same wherever it is built.
const compile = (upstream: string, engine: string, rust: string): string => {
  run(
    upstream,
    {},
    "rustup",
    "toolchain",
    "install",
    rust,
    "--profile",
    "minimal",
    "--target",
    "wasm32-unknown-unknown",
  );
  const home = process.env["CARGO_HOME"] ?? path.join(os.homedir(), ".cargo");
  const sysroot = execFileSync("rustc", [`+${rust}`, "--print", "sysroot"], {
    encoding: "utf8",
  }).trim();
  const flags = [
    "-C target-feature=+simd128,+relaxed-simd",
    `--remap-path-prefix=${upstream}=/src`,
    `--remap-path-prefix=${home}=/cargo`,
    `--remap-path-prefix=${sysroot}=/rust`,
  ].join(" ");
  // Neither has a dependency, so nothing is fetched.
  run(
    path.join(upstream, "web/wasm"),
    { RUSTFLAGS: flags },
    "cargo",
    `+${rust}`,
    "build",
    "--offline",
    "--release",
    "--target",
    "wasm32-unknown-unknown",
  );
  return path.join(
    upstream,
    "web/wasm/target/wasm32-unknown-unknown/release",
    `${engine}_web.wasm`,
  );
};

const SHARED = "@arroxy/engine/program";
const script = (file: string): string => {
  const code = stripTypeScriptTypes(fs.readFileSync(path.join(root, file), "utf8"));
  return code.replaceAll(`"${SHARED}"`, '"./shared.mjs"');
};

const build = async (engine: string, pin: Pin, out: string, printHash: boolean) => {
  // The same folder on every machine: cargo makes a crate's names from where it
  // lies, so another one compiles to other bytes.
  const work = path.join("/tmp/arroxy-engines", engine);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const upstream = path.join(work, "upstream");
    fs.mkdirSync(upstream);
    run(upstream, {}, "git", "init", "-q");
    run(upstream, {}, "git", "fetch", "-q", "--depth", "1", `${pin.repository}.git`, pin.commit);
    run(upstream, {}, "git", "checkout", "-q", "--detach", pin.commit);

    const wasm = compile(upstream, engine, pin.rust);
    const { sha256 } = checkedOf(wasm);
    if (printHash) console.log(`${engine} ${sha256}`);
    else if (sha256 !== pin.wasm)
      throw new Error(`${engine}: compiled to ${sha256}, pinned is ${pin.wasm}`);

    const stage = path.join(work, "stage");
    fs.mkdirSync(stage);
    fs.copyFileSync(wasm, path.join(stage, `${engine}.wasm`));
    fs.writeFileSync(
      path.join(stage, `${engine}.mjs`),
      script(`packages/engine-${engine}/src/program.ts`),
    );
    fs.writeFileSync(path.join(stage, "shared.mjs"), script("packages/engine/src/program.ts"));
    fs.writeFileSync(path.join(stage, "package.json"), '{"type":"module"}\n');
    fs.copyFileSync(path.join(root, "LICENSE"), path.join(stage, "LICENSE.txt"));
    fs.writeFileSync(path.join(stage, "THIRD_PARTY_NOTICES.txt"), notices(engine, pin, upstream));

    const source = path.join(work, "source");
    fs.mkdirSync(source);
    for (const f of [
      "Cargo.toml",
      "LICENSE",
      "README.md",
      "src",
      "include",
      "web/wasm/Cargo.toml",
      "web/wasm/src",
    ])
      fs.cpSync(path.join(upstream, f), path.join(source, engine, f), { recursive: true });
    for (const f of [
      `packages/engine-${engine}/src/program.ts`,
      "packages/engine/src/program.ts",
      "scripts/engines/build.ts",
      "scripts/engines/pins.json",
      "scripts/engines/silero-vad-license.txt",
      "packages/engine/src/modelFiles.ts",
      "packages/manifest/src/manifest.ts",
      "packages/manifest/src/tar.ts",
      "LICENSE",
    ])
      fs.cpSync(path.join(root, f), path.join(source, "arroxy", f));
    fs.writeFileSync(
      path.join(source, "SOURCES.txt"),
      `${engine}: ${pin.repository} at ${pin.commit}, without its models and demo page.\narroxy: Arroxy's script around it, and the recipe that builds both.\n`,
    );

    const archive = `${engine}-${pin.version}.tar.br`;
    const sourceArchive = `${engine}-${pin.version}-source.tar`;
    await packTarBr(stage, path.join(out, archive));
    await packTar(source, path.join(out, sourceArchive));

    const models = path.join(out, "models", engine);
    fs.mkdirSync(models, { recursive: true });
    for (const [file, is] of Object.entries(pin.models)) {
      const from = path.join(upstream, "models", file);
      const has = checkedOf(from);
      if (has.sha256 !== is.sha256 || has.size !== is.size)
        throw new Error(`${engine}: ${file} is ${has.sha256}, pinned is ${is.sha256}`);
      fs.copyFileSync(from, path.join(models, file));
    }
    return {
      version: pin.version,
      licence: pin.licence,
      program: {
        archive,
        files: { program: `${engine}.mjs`, wasm: `${engine}.wasm` },
        ...checkedOf(path.join(out, archive)),
      },
      source: { archive: sourceArchive, ...checkedOf(path.join(out, sourceArchive)) },
      needs: pin.needs,
      models: pin.models,
    } satisfies Engines[string];
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

// The rest of it and its README say Apache-2.0.
const WRAPPER =
  "  The part that opens it to a page, web/wasm, still names\nGPL-3.0-or-later as its licence, whose text stands at https://www.gnu.org/licenses/gpl-3.0.txt.";

// Its licence whole, what its author says of the models' making, and Silero's own licence.
const notices = (engine: string, pin: Pin, upstream: string): string => {
  const read = (f: string) => fs.readFileSync(path.join(upstream, f), "utf8").trim();
  const readme = read("README.md");
  const said = readme.indexOf("### License");
  if (said < 0) throw new Error(`${engine}: its README has no License section any more`);
  return [
    `${engine}.wasm, and the model files Arroxy gets for it, are ${engine}'s:\n${pin.repository} at ${pin.commit}, unchanged.${engine === "tinytranslate" ? WRAPPER : ""}\n\n${readme.slice(said)}`,
    read("LICENSE"),
    ...(engine === "tinyasr"
      ? [
          `silero_vad.onnx is Silero VAD, https://github.com/snakers4/silero-vad:\n\n${fs.readFileSync(path.join(import.meta.dirname, "silero-vad-license.txt"), "utf8").trim()}`,
        ]
      : []),
  ]
    .join(`\n\n${"-".repeat(72)}\n\n`)
    .concat("\n");
};

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    engine: { type: "string" },
    "print-hash": { type: "boolean", default: false },
  },
});
if (values.out === undefined) {
  console.error(
    "usage: node scripts/engines/build.ts --out <folder> [--engine <name>] [--print-hash]",
  );
  process.exit(64);
}
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const pins = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "pins.json"), "utf8")) as {
  readonly [engine: string]: Pin;
};
const list: { [engine: string]: Engines[string] } = {};
for (const [engine, pin] of Object.entries(pins))
  if (values.engine === undefined || values.engine === engine)
    list[engine] = await build(engine, pin, out, values["print-hash"]);
fs.writeFileSync(path.join(out, "engines.json"), `${JSON.stringify(list, null, 2)}\n`);
