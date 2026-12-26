import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { crc32 } from "node:zlib";
import {
  hostBundle,
  hostCommand,
  hostConfig,
  hostLine,
  hostLink,
  type HostCommand,
  type HostFacts,
} from "../src/hostCommand.ts";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy host it's "));
  dirs.push(dir);
  return dir;
};

// Starts the config's entry as an agent host does: the command by the
// path it names, with the variables it names and none of a terminal's,
// in a folder of its own.
const startAsHost = (config: string, cwd: string) => {
  const entry = (
    JSON.parse(config) as {
      mcpServers: { arroxy: { command: string; args: Array<string>; env?: object } };
    }
  ).mcpServers.arroxy;
  const system = process.platform === "win32" ? { SystemRoot: process.env["SystemRoot"] } : {};
  const run = spawnSync(entry.command, entry.args, {
    cwd,
    encoding: "utf8",
    env: { ...system, ...entry.env },
  });
  return JSON.parse(run.stdout) as unknown;
};

const runs = (c: HostCommand) => {
  if (c._tag !== "runs") throw new Error(`no command: ${c.reason}`);
  return c;
};

it("the host's entry runs the CLI's mcp on the app's binary in Node mode, from any folder with nothing of a terminal's, with a data folder other than the user's; a checkout's on plain Node", () => {
  const dir = tempDir();
  // The CLI: says whether it runs in Node mode, what it was given and the
  // data folder it would reach.
  const entry = path.join(dir, "cli.mjs");
  fs.writeFileSync(
    entry,
    "console.log(JSON.stringify({ mode: process.env.ELECTRON_RUN_AS_NODE ?? null, args: process.argv.slice(2), data: process.env.ARROXY_DATA ?? null }))",
  );
  const facts: HostFacts = {
    runtime: process.execPath,
    entry,
    node: false,
    install: { kind: "tarball", file: process.execPath },
    env: {},
  };
  const elsewhere = path.join(dir, "data");
  const start = (f: HostFacts) => startAsHost(hostConfig(runs(hostCommand(f))), os.tmpdir());
  expect({
    app: start(facts),
    otherData: start({ ...facts, data: elsewhere }),
    installer: start({ ...facts, install: { kind: "installer", winget: false } }),
    mac: start({ ...facts, install: { kind: "mac_app", homebrew: false } }),
    checkout: start({ ...facts, node: true, install: { kind: "none" }, data: elsewhere }),
  }).toEqual({
    app: { mode: "1", args: ["mcp"], data: null },
    otherData: { mode: "1", args: ["mcp"], data: elsewhere },
    installer: { mode: "1", args: ["mcp"], data: null },
    mac: { mode: "1", args: ["mcp"], data: null },
    checkout: { mode: null, args: ["mcp"], data: elsewhere },
  });
});

// The AppImage's runtime sets `ARGV0` from the name it was started by
// (docs.appimage.org, "Environment variables"), and started as `arroxy` the
// app runs the CLI; the binary inside lies in a mount that ends with each
// run, so the entry names the AppImage's own file.
it.skipIf(process.platform === "win32")(
  "an AppImage's entry starts the AppImage's own file under the name arroxy, with mcp",
  () => {
    const dir = tempDir();
    // Node under the AppImage's name runs the script `mcp` in the host's
    // folder, which says the name it was started by and its arguments.
    const appImage = path.join(dir, "Arroxy.AppImage");
    fs.symlinkSync(process.execPath, appImage);
    fs.writeFileSync(
      path.join(dir, "mcp"),
      "console.log(JSON.stringify({ name: process.argv0, args: process.argv.slice(2) }))",
    );
    const config = hostConfig(
      runs(
        hostCommand({
          runtime: "/tmp/.mount_Arroxy/arroxy",
          entry: "/tmp/.mount_Arroxy/resources/app/dist/cli.js",
          node: false,
          install: { kind: "appimage", file: appImage },
          env: {},
        }),
      ),
    );
    // A host finds `bash` on its own PATH.
    const { command, args } = (
      JSON.parse(config) as { mcpServers: { arroxy: { command: string; args: Array<string> } } }
    ).mcpServers.arroxy;
    const run = spawnSync(command, args, { cwd: dir, encoding: "utf8" });
    expect(command).toBe("bash");
    expect(JSON.parse(run.stdout)).toEqual({ name: "arroxy", args: [] });
  },
);

// What the Flatpak sees inside its sandbox, from `env` there on GNOME 50 with
// Flatpak 1.16 and, for `:99.0`, from the source of Flatpak 1.12
// (flatpak-run.c); its session bus reads as /run/flatpak/bus there.
it("a Flatpak's entry names the desktop session it was copied in, Wayland's display or X11's, for an agent app that passes its servers almost no variables", () => {
  const session = (env: Record<string, string>) =>
    runs(
      hostCommand({
        runtime: "/app/main/arroxy",
        entry: "/app/main/resources/app/dist/cli.js",
        node: false,
        install: { kind: "flatpak" },
        env: {
          XDG_RUNTIME_DIR: "/run/user/1000",
          DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/flatpak/bus",
          ...env,
        },
      }),
    ).env;
  const user = {
    XDG_RUNTIME_DIR: "/run/user/1000",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
  };
  expect({
    wayland: session({ WAYLAND_DISPLAY: "wayland-0" }),
    x11: session({ DISPLAY: ":1", XAUTHORITY: "/run/flatpak/Xauthority" }),
    "x11, an older Flatpak": session({ DISPLAY: ":99.0" }),
  }).toEqual({
    wayland: { ...user, WAYLAND_DISPLAY: "wayland-0" },
    x11: { ...user, DISPLAY: ":1" },
    "x11, an older Flatpak": { ...user, DISPLAY: ":0" },
  });
});

it("an install with an arroxy command runs it by its path; a Flatpak runs the CLI in its sandbox through flatpak run; the portable build and an app on its disk image have none, saying why", () => {
  const facts: HostFacts = {
    runtime: "/app/main/arroxy",
    entry: "/app/main/resources/app/dist/cli.js",
    node: false,
    install: { kind: "flatpak" },
    env: {},
  };
  expect({
    shim: hostCommand({ ...facts, shim: "/home/jo/.local/bin/arroxy", install: { kind: "none" } }),
    flatpak: hostCommand({ ...facts, data: "/data" }),
    portable: hostCommand({ ...facts, install: { kind: "portable", file: "D:\\Arroxy.exe" } }),
    scoop: hostCommand({
      ...facts,
      install: { kind: "scoop", file: "C:\\scoop\\apps\\arroxy\\a.exe" },
    }),
    disk: hostCommand({ ...facts, install: { kind: "mac_not_moved" } }),
  }).toEqual({
    shim: { _tag: "runs", command: "/home/jo/.local/bin/arroxy", args: ["mcp"], env: {} },
    // flatpak-run(1): `flatpak run [OPTION...] APP [ARGUMENT...]`, a
    // variable by `--env=VAR=VALUE`, the program by `--command`.
    flatpak: {
      _tag: "runs",
      command: "flatpak",
      args: [
        "run",
        "--env=ELECTRON_RUN_AS_NODE=1",
        "--env=ARROXY_DATA=/data",
        "--command=/app/main/arroxy",
        "io.github.antonio_orionus.Arroxy",
        "/app/main/resources/app/dist/cli.js",
        "mcp",
      ],
      env: {},
    },
    portable: { _tag: "unsupported", reason: "portable" },
    scoop: { _tag: "unsupported", reason: "portable" },
    disk: { _tag: "unsupported", reason: "not_moved" },
  });
  // An entry with no variables has no `env`.
  expect(JSON.parse(hostConfig(runs(hostCommand({ ...facts, shim: "/a/arroxy" }))))).toEqual({
    mcpServers: { arroxy: { command: "/a/arroxy", args: ["mcp"] } },
  });
});

// An entry with variables and a path a link must escape: a space, `&`,
// `#`, `%41`, and `~?>ü ü?>`, which make its base64 hold `+`, `/` and `=`.
const odd = runs(
  hostCommand({
    runtime: "/Applications/Arroxy it's.app/Contents/MacOS/Arroxy",
    entry: "/Applications/Arroxy it's.app/Contents/Resources/app/dist/cli.js",
    node: false,
    install: { kind: "mac_app", homebrew: false },
    data: "/Users/jo/Arroxy & #data %41 ~?>ü ü?>",
    env: {},
  }),
);
const entryOf = (c: HostCommand) =>
  (JSON.parse(hostConfig(runs(c))) as { mcpServers: { arroxy: unknown } }).mcpServers.arroxy;

// Each link read back as its app's docs say it is written: Cursor's ("MCP
// install links") and LM Studio's ("Add to LM Studio") carry the server's
// entry as base64 JSON in `config`, its name in `name`; VS Code's ("Create
// an MCP installation URL") the entry with its name, as URL-encoded JSON, and
// VSCodium's the same under the scheme its own build registers, `vscodium`;
// Kiro's ("Share MCP servers") is a web link on kiro.dev, `name` and the
// entry as URL-encoded JSON in `config`.
it("each app's install link carries the entry a host's settings take, named arroxy, in that app's own format", () => {
  const query = (link: string, scheme: string) => {
    expect(link.startsWith(scheme)).toBe(true);
    return new URL(link).searchParams;
  };
  const fromBase64 = (q: URLSearchParams) => ({
    name: q.get("name"),
    config: JSON.parse(Buffer.from(q.get("config")!, "base64").toString("utf8")) as unknown,
  });
  const vscode = hostLink(odd, "vscode");
  expect(vscode.startsWith("vscode:mcp/install?")).toBe(true);
  expect(hostLink(odd, "vscodium")).toBe(vscode.replace("vscode:", "vscodium:"));
  // The entry's base64 holds what a query reads otherwise: `+` as a space.
  expect(Buffer.from(JSON.stringify(entryOf(odd))).toString("base64")).toMatch(
    /^(?=.*\+)(?=.*\/).*=$/,
  );
  expect({
    cursor: fromBase64(
      query(hostLink(odd, "cursor"), "cursor://anysphere.cursor-deeplink/mcp/install?"),
    ),
    lmstudio: fromBase64(query(hostLink(odd, "lmstudio"), "lmstudio://add_mcp?")),
    vscode: JSON.parse(decodeURIComponent(new URL(vscode).search.slice(1))) as unknown,
    kiro: (() => {
      const q = query(hostLink(odd, "kiro"), "https://kiro.dev/launch/mcp/add?");
      return { name: q.get("name"), config: JSON.parse(q.get("config")!) as unknown };
    })(),
  }).toEqual({
    cursor: { name: "arroxy", config: entryOf(odd) },
    lmstudio: { name: "arroxy", config: entryOf(odd) },
    vscode: { name: "arroxy", ...(entryOf(odd) as object) },
    kiro: { name: "arroxy", config: entryOf(odd) },
  });
});

// The archive read as APPNOTE.TXT lays it out: the end record, then each
// central record's name, size and offset, then its local header's data.
const unzip = (zip: Buffer) => {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files: Record<string, Buffer> = {};
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const [method, crc, size, nameLength, local] = [
      zip.readUInt16LE(at + 10),
      zip.readUInt32LE(at + 16),
      zip.readUInt32LE(at + 20),
      zip.readUInt16LE(at + 28),
      zip.readUInt32LE(at + 42),
    ];
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    expect({ method, crc }).toEqual({ method: 0, crc: crc32(data) });
    files[name] = data;
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
};

// MCPB's manifest 0.3 (github.com/modelcontextprotocol/mcpb, MANIFEST.md):
// manifest_version, name, version, description, author.name and server
// required; Claude Desktop runs server.mcp_config's command with its args
// and env.
it("Claude Desktop's install file is an MCPB bundle with the app's icon, whose server runs the CLI's mcp as the host's entry does", () => {
  const dir = tempDir();
  const entry = path.join(dir, "cli.mjs");
  fs.writeFileSync(
    entry,
    "console.log(JSON.stringify({ mode: process.env.ELECTRON_RUN_AS_NODE ?? null, args: process.argv.slice(2), data: process.env.ARROXY_DATA ?? null }))",
  );
  const c = runs(
    hostCommand({
      runtime: process.execPath,
      entry,
      node: false,
      install: { kind: "tarball", file: process.execPath },
      data: path.join(dir, "data"),
      env: {},
    }),
  );
  const icon = Buffer.from("a PNG's bytes");
  const files = unzip(hostBundle(c, "2.1.0", "darwin", icon));
  const manifest = JSON.parse(files["manifest.json"]!.toString("utf8")) as {
    manifest_version: string;
    name: string;
    version: string;
    description: string;
    author: { name: string };
    icon: string;
    server: {
      type: string;
      mcp_config: { command: string; args: Array<string>; env: Record<string, string> };
    };
    compatibility: { platforms: Array<string> };
  };
  expect({
    files: Object.keys(files).sort(),
    icon: files[manifest.icon],
    manifest: {
      ...manifest,
      description: typeof manifest.description,
      author: typeof manifest.author.name,
      server: manifest.server.type,
    },
    config: manifest.server.mcp_config,
  }).toEqual({
    files: ["icon.png", "manifest.json"],
    icon,
    manifest: {
      manifest_version: "0.3",
      name: "arroxy",
      display_name: "Arroxy",
      version: "2.1.0",
      description: "string",
      author: "string",
      icon: "icon.png",
      server: "binary",
      compatibility: { platforms: ["darwin"] },
    },
    config: entryOf(c),
  });
  const { command, args, env } = manifest.server.mcp_config;
  const system = process.platform === "win32" ? { SystemRoot: process.env["SystemRoot"] } : {};
  const ran = spawnSync(command, args, {
    cwd: os.tmpdir(),
    encoding: "utf8",
    env: { ...system, ...env },
  });
  expect(JSON.parse(ran.stdout)).toEqual({
    mode: "1",
    args: ["mcp"],
    data: path.join(dir, "data"),
  });
});

// The row says what a host runs, and a host starts a program without a
// shell: on Windows it reads the line as a program's command line, so a path
// with a space is in double quotes, not PowerShell's call operator.
it("the command line a host runs, on Windows, puts a path with a space in double quotes and has no PowerShell syntax", () => {
  const runs = (command: string) => ({ _tag: "runs" as const, command, args: ["mcp"], env: {} });
  expect({
    spaced: hostLine(runs("C:\\Users\\Jo Smith\\Arroxy\\arroxy.exe"), "win32"),
    plain: hostLine(runs("C:\\Arroxy\\arroxy.exe"), "win32"),
    posix: hostLine(runs("/Users/jo/My Apps/arroxy"), "darwin"),
  }).toEqual({
    spaced: '"C:\\Users\\Jo Smith\\Arroxy\\arroxy.exe" mcp',
    plain: "C:\\Arroxy\\arroxy.exe mcp",
    posix: "'/Users/jo/My Apps/arroxy' mcp",
  });
});
