// Builds the shell's native module (Cargo.toml) for x64 Windows, the
// one Windows build Arroxy ships, with cargo and MinGW: Rust's standard
// library for `x86_64-pc-windows-gnu` and `x86_64-w64-mingw32-gcc`, with
// which a Linux or macOS host cross-compiles.  Offline and locked: the crates come
// from cargo's cache, filled once by `cargo fetch`, so a build reaches no
// registry and takes exactly what Cargo.lock names.
//
//   node packages/shell/native/build.ts <out.node>

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const crate = fileURLToPath(new URL(".", import.meta.url));
const TARGET = "x86_64-pc-windows-gnu";
const LINKER = "x86_64-w64-mingw32-gcc";
const OBJDUMP = "x86_64-w64-mingw32-objdump";

const ran = (command: string, args: ReadonlyArray<string>, env?: NodeJS.ProcessEnv) =>
  spawnSync(command, args, { cwd: crate, encoding: "utf8", env: { ...process.env, ...env } });

/** What this host lacks to build the module; empty when it has it all. */
export const missing = (): ReadonlyArray<string> => {
  const lacks: Array<string> = [];
  if (ran("cargo", ["--version"]).status !== 0) lacks.push("cargo");
  const std = ran("rustc", ["--print", "target-libdir", "--target", TARGET]);
  if (std.status !== 0 || !fs.existsSync(std.stdout.trim()))
    lacks.push(`Rust's standard library for ${TARGET}`);
  for (const tool of [LINKER, OBJDUMP]) if (ran(tool, ["--version"]).status !== 0) lacks.push(tool);
  return lacks;
};

// Why the DLL at `dll` wouldn't load in Electron as the module, if it
// wouldn't: it must import no `libnode.dll`, which the stub stood for, and
// export N-API's entry point.
const misbuilt = (dll: string) => {
  const dumped = ran(OBJDUMP, ["-p", dll]);
  if (dumped.status !== 0) return `${OBJDUMP} couldn't read it: ${dumped.stderr}`;
  if (/DLL Name:\s*libnode\.dll/i.test(dumped.stdout)) return "it imports libnode.dll";
  if (!/\bnapi_register_module_v1\b/.test(dumped.stdout))
    return "it exports no napi_register_module_v1";
  return undefined;
};

/** Builds the module into `out`; throws, naming what's missing, on a host without Rust. */
export const buildSessionModule = (out: string) => {
  const lacks = missing();
  if (lacks.length > 0)
    throw new Error(`No Rust build here for the shell's native module: no ${lacks.join(", ")}`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-native-"));
  try {
    // napi's build script links MinGW builds to `libnode.dll`, which
    // Electron doesn't have; the module looks N-API up in the process that
    // loads it instead (napi's `dyn-symbols`), so an empty one satisfies
    // the link and nothing of it is imported.
    const stub = path.join(work, "stub");
    fs.mkdirSync(stub);
    fs.writeFileSync(path.join(stub, "stub.c"), "void arroxy_libnode_stub(void) {}\n");
    const made = ran(LINKER, [
      "-shared",
      "-o",
      path.join(stub, "libnode.dll"),
      path.join(stub, "stub.c"),
    ]);
    if (made.status !== 0) throw new Error(`The link stub didn't build: ${made.stderr}`);
    const target = path.join(work, "target");
    const built = spawnSync(
      "cargo",
      ["build", "--release", "--offline", "--locked", "--target", TARGET],
      {
        cwd: crate,
        stdio: "inherit",
        env: {
          ...process.env,
          CARGO_TARGET_DIR: target,
          LIBNODE_PATH: stub,
          [`CARGO_TARGET_${TARGET.toUpperCase().replaceAll("-", "_")}_LINKER`]: LINKER,
        },
      },
    );
    if (built.status !== 0) throw new Error(`cargo couldn't build the module (${built.status})`);
    const dll = path.join(target, TARGET, "release", "arroxy_session.dll");
    const wrong = misbuilt(dll);
    if (wrong !== undefined) throw new Error(`The module built wrong: ${wrong}`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(dll, out);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const out = process.argv[2];
  if (out === undefined) {
    process.stderr.write("usage: node packages/shell/native/build.ts <out.node>\n");
    process.exit(2);
  }
  try {
    buildSessionModule(path.resolve(out));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  }
}
