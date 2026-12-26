// Builds the shell's native module (Cargo.toml) for x64 Windows, the
// one Windows build Arroxy ships, with cargo and MinGW: Rust's standard
// library for `x86_64-pc-windows-gnu` and `x86_64-w64-mingw32-gcc`, with
// which a Linux or macOS host cross-compiles.  Offline and locked: the crates come
// from cargo's cache, filled once by `cargo fetch`, so a build reaches no
// registry and takes exactly what Cargo.lock names.  The release build runs
// it without the packages' install, so it imports no package.
//
//   node packages/shell/native/build.ts <out.node> <version>

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { fileDetails } from "../package/fileDetails.ts";

const crate = fileURLToPath(new URL(".", import.meta.url));
const TARGET = "x86_64-pc-windows-gnu";
const LINKER = "x86_64-w64-mingw32-gcc";
const OBJDUMP = "x86_64-w64-mingw32-objdump";
const WINDRES = "x86_64-w64-mingw32-windres";

const ran = (command: string, args: ReadonlyArray<string>, env?: NodeJS.ProcessEnv) =>
  spawnSync(command, args, { cwd: crate, encoding: "utf8", env: { ...process.env, ...env } });

/** What this host lacks to build the module; empty when it has it all. */
export const missing = (): ReadonlyArray<string> => {
  const lacks: Array<string> = [];
  if (ran("cargo", ["--version"]).status !== 0) lacks.push("cargo");
  const std = ran("rustc", ["--print", "target-libdir", "--target", TARGET]);
  if (std.status !== 0 || !fs.existsSync(std.stdout.trim()))
    lacks.push(`Rust's standard library for ${TARGET}`);
  for (const tool of [LINKER, OBJDUMP, WINDRES])
    if (ran(tool, ["--version"]).status !== 0) lacks.push(tool);
  return lacks;
};

// Why the DLL at `dll` wouldn't load in Electron as the module, if it
// wouldn't: it must import no `libnode.dll`, which the stub stood for, and
// export N-API's entry point.  Or why it isn't the module of `version`: the
// linker takes a module with no details as well.
const misbuilt = (dll: string, version: string) => {
  const dumped = ran(OBJDUMP, ["-p", dll]);
  if (dumped.status !== 0) return `${OBJDUMP} couldn't read it: ${dumped.stderr}`;
  if (/DLL Name:\s*libnode\.dll/i.test(dumped.stdout)) return "it imports libnode.dll";
  if (!/\bnapi_register_module_v1\b/.test(dumped.stdout))
    return "it exports no napi_register_module_v1";
  const named = Buffer.from(`ProductVersion\0${fileDetails(version, "").version}\0`, "utf16le");
  if (!fs.readFileSync(dll).includes(named)) return `its file details don't say ${version}`;
  return undefined;
};

// The module's details as a Windows resource, in US English and Unicode.
const detailsSource = (version: string) => {
  const d = fileDetails(version, "Arroxy session module");
  const numbers = d.version.replaceAll(".", ",");
  const values = {
    CompanyName: d.company,
    FileDescription: d.description,
    FileVersion: d.version,
    ProductName: d.product,
    ProductVersion: d.version,
  };
  return `1 VERSIONINFO
FILEVERSION ${numbers}
PRODUCTVERSION ${numbers}
FILEOS 0x40004
FILETYPE 2
{
  BLOCK "StringFileInfo" {
    BLOCK "040904B0" {
${Object.entries(values)
  .map(([name, value]) => `      VALUE ${JSON.stringify(name)}, ${JSON.stringify(value)}\n`)
  .join("")}    }
  }
  BLOCK "VarFileInfo" { VALUE "Translation", 0x409, 1200 }
}
`;
};

/** Builds the module of Arroxy `version` into `out`; throws, naming what's missing, on a host without Rust. */
export const buildSessionModule = (out: string, version: string) => {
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
    const source = path.join(work, "details.rc");
    const details = path.join(work, "details.o");
    fs.writeFileSync(source, detailsSource(version));
    const compiled = ran(WINDRES, [source, details]);
    if (compiled.status !== 0)
      throw new Error(`The module's file details didn't build: ${compiled.stderr}`);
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
          ARROXY_FILE_DETAILS: details,
          [`CARGO_TARGET_${TARGET.toUpperCase().replaceAll("-", "_")}_LINKER`]: LINKER,
        },
      },
    );
    if (built.status !== 0) throw new Error(`cargo couldn't build the module (${built.status})`);
    const dll = path.join(target, TARGET, "release", "arroxy_session.dll");
    const wrong = misbuilt(dll, version);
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
  const version = process.argv[3];
  if (out === undefined || version === undefined) {
    process.stderr.write("usage: node packages/shell/native/build.ts <out.node> <version>\n");
    process.exit(2);
  }
  try {
    buildSessionModule(path.resolve(out), version);
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  }
}
