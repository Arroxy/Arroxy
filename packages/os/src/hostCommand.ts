// What another program runs to start one of Arroxy's on this install: an
// agent host its MCP server, `arroxy mcp`, the one answer `arroxy mcp --help`
// and the Agents screen both show, and a browser the browser host, which the
// launcher the app writes for it names (packages/shell/src/browsers.ts).  A
// desktop host starts it with neither a terminal's PATH,
// which often lacks `~/.local/bin`, nor its folder, so every program is
// named by its absolute path but for the system's own (`flatpak`, `bash`).

import { argv, commandLine } from "./commandLine.ts";
import { FLATPAK_ID, type Install } from "./installKind.ts";
import { zip } from "./zip.ts";

/** What `hostCommand` reads: the install's facts, which a test gives. */
export interface HostFacts {
  // This install's `arroxy` command, by its absolute path, where it has
  // one that runs this app: the app's own, which the Windows installer
  // writes too (packages/shell/src/command.ts), or Homebrew's link to the
  // macOS bundle's (packages/shell/package/arroxy.sh).
  readonly shim?: string | undefined;
  // The binary the program runs on, and its entry script on it: the CLI's for
  // `arroxy mcp`.
  readonly runtime: string;
  readonly entry: string;
  // Whether `runtime` is plain Node, as a checkout's CLI runs on, rather
  // than the app's binary, which runs a script only in Node mode.
  readonly node: boolean;
  readonly install: Install;
  // The data folder the adapter is to reach when it isn't the one a run
  // with no `ARROXY_DATA` reaches, such as a checkout's or a test's.
  readonly data?: string | undefined;
  // The variables this run has, by which the Flatpak's entry names the
  // desktop session.
  readonly env: { readonly [name: string]: string | undefined };
}

/**
 * A program of Arroxy's a host starts: the name an AppImage is started under
 * to run it in place of the app (packages/shell/src/appImageCommand.ts), and
 * what its entry script is given.
 */
export interface Hosted {
  readonly name: string;
  readonly args: ReadonlyArray<string>;
  // Whether a command that lasts only while the app runs will do, as the
  // portable build's, which whoever keeps it is given anew at each start.
  readonly whileOpen?: true;
}
export const MCP: Hosted = { name: "arroxy", args: ["mcp"] };
/** The browser host (packages/browser-host), a script of its own. */
export const BROWSER_HOST: Hosted = {
  name: "arroxy-browser-host",
  args: [],
  whileOpen: true,
};

/**
 * The command, its arguments and the variables it needs, or why this
 * install has none a host could keep: the portable build unpacks itself
 * into a new folder at each start, and an app still on its disk image or
 * where macOS translocated it runs from a path that ends with this run.
 */
export type HostCommand =
  | {
      readonly _tag: "runs";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, string>>;
    }
  | { readonly _tag: "unsupported"; readonly reason: "portable" | "not_moved" };

// The variables `flatpak run` finds the user's desktop session by: it gives
// the sandbox only the session bus and the display its own environment names,
// and a host may hand its server little more than HOME and PATH, as Codex and
// the MCP SDK's default do.  Inside the sandbox the display's name reads as
// outside it, but X11's before Flatpak 1.14 (always `:99.0`) and its cookie
// don't, nor does the bus; the runtime folder always reads as the one systemd
// and elogind make, `/run/user/<uid>`.  So the folder and the bus are theirs,
// X11's unknown name its usual one, and no cookie is named: X11 desktops
// commonly let their own user in without it.  A display of another computer,
// as `ssh -X` lends one, is none to keep.  Each stayed the same from login to
// login on GNOME, KDE and Xfce.  Two limits:
// - The entry is for this user on this kind of desktop.  Another user's, or
//   one after a change between X11 and Wayland, must be copied again, which
//   the adapter's answer says (packages/mcp/src/core.ts).
// - Where the session bus isn't in that folder, as when `dbus-launch` starts
//   it, the entry names one that isn't there, even to a host that passes the
//   right one.
const sessionOf = ({
  XDG_RUNTIME_DIR: folder,
  WAYLAND_DISPLAY: wayland,
  DISPLAY: x11,
}: HostFacts["env"]): Record<string, string> => ({
  ...(folder
    ? { XDG_RUNTIME_DIR: folder, DBUS_SESSION_BUS_ADDRESS: `unix:path=${folder}/bus` }
    : {}),
  ...(wayland
    ? { WAYLAND_DISPLAY: wayland }
    : x11?.startsWith(":")
      ? { DISPLAY: x11 === ":99.0" ? ":0" : x11 }
      : {}),
});

/**
 * The shim where there is one, which an update or a moved app keeps
 * pointing at the app.  Without one: the Flatpak's binary inside its
 * sandbox, through `flatpak run` (flatpak-run(1)), in this run's desktop
 * session (`sessionOf`); the AppImage started
 * under the name `arroxy`, which runs the CLI rather than the app
 * (packages/shell/src/appImageCommand.ts), since the binary inside it
 * lies in a mount that ends with each run; else the CLI's entry on the
 * binary in Node mode.  A Snap, which no package Arroxy ships is, runs as
 * the last.
 */
export const hostCommand = (f: HostFacts, hosted: Hosted = MCP): HostCommand => {
  const data: Record<string, string> = f.data === undefined ? {} : { ARROXY_DATA: f.data };
  const runs = (command: string, args: ReadonlyArray<string>, env = data): HostCommand => ({
    _tag: "runs",
    command,
    args,
    env,
  });
  if (f.shim !== undefined) return runs(f.shim, hosted.args);
  const kind = f.install.kind;
  if ((kind === "portable" || kind === "scoop") && hosted.whileOpen !== true)
    return { _tag: "unsupported", reason: "portable" };
  if (kind === "mac_not_moved") return { _tag: "unsupported", reason: "not_moved" };
  if (kind === "flatpak")
    return runs(
      "flatpak",
      [
        "run",
        "--env=ELECTRON_RUN_AS_NODE=1",
        ...Object.entries(data).map(([k, v]) => `--env=${k}=${v}`),
        `--command=${f.runtime}`,
        FLATPAK_ID,
        f.entry,
        ...hosted.args,
      ],
      sessionOf(f.env),
    );
  if (kind === "appimage")
    // The AppImage's runtime tells the app the name it was started by in
    // `ARGV0`; `exec -a` is bash's, which /bin/sh may not have.
    return runs("bash", [
      "-c",
      `exec -a ${[hosted.name, '"$0"', ...hosted.args].join(" ")}`,
      f.install.file,
    ]);
  return runs(
    f.runtime,
    [f.entry, ...hosted.args],
    f.node ? data : { ELECTRON_RUN_AS_NODE: "1", ...data },
  );
};

type Runs = Extract<HostCommand, { _tag: "runs" }>;

// One server's entry, as every host's format nests it: no `env` when empty.
const server = (c: Runs) => ({
  command: c.command,
  args: c.args,
  ...(Object.keys(c.env).length === 0 ? {} : { env: c.env }),
});

/**
 * The entry for the host's MCP servers, in the `mcpServers` shape most
 * hosts' settings files take (Claude Desktop's, Cursor's, Gemini CLI's),
 * as JSON a person pastes.
 */
export const hostConfig = (c: Runs): string =>
  JSON.stringify({ mcpServers: { arroxy: server(c) } }, null, 2);

/**
 * The command and its arguments as one line a host runs, without its
 * variables.  A host starts a program without a shell, so on Windows the
 * line is a program's command line (a path with a space in double quotes),
 * never PowerShell's `& "…"`; elsewhere it is a POSIX shell's, which fits
 * both a host and a terminal.
 */
export const hostLine = (c: Runs, platform: NodeJS.Platform = process.platform): string =>
  platform === "win32"
    ? [c.command, ...c.args].map((w) => argv(w)).join(" ")
    : commandLine([c.command, ...c.args], platform);

/**
 * The agent hosts Arroxy is added to in one click: Claude Desktop by an
 * MCPB bundle it installs (`hostBundle`), the others by a link that opens
 * them (`hostLink`).  Each asks the person before it adds the server.
 */
export type HostApp = "claude" | "cursor" | "vscode" | "vscodium" | "lmstudio" | "kiro";

/** The hosts offered on `platform`: Claude Desktop has no Linux build. */
export const hostApps = (platform: NodeJS.Platform): ReadonlyArray<HostApp> =>
  platform === "linux"
    ? ["cursor", "vscode", "vscodium", "lmstudio", "kiro"]
    : ["claude", "cursor", "vscode", "vscodium", "lmstudio", "kiro"];

/**
 * The link that opens `app` at its own prompt to add this server, in that
 * app's format: Cursor's and LM Studio's carry the entry as base64 JSON
 * with its name apart (Cursor's docs, "MCP install links"; LM Studio's,
 * "Add to LM Studio"), VS Code's the entry with its name as URL-encoded
 * JSON (VS Code's MCP extension guide, "Create an MCP installation URL"),
 * VSCodium's the same under its own scheme (its build's `urlProtocol`),
 * and Kiro's is a web link on kiro.dev that opens Kiro, the entry as
 * URL-encoded JSON in `config` (Kiro's docs, "Share MCP servers").
 */
export const hostLink = (c: Runs, app: Exclude<HostApp, "claude">): string => {
  const base64 = encodeURIComponent(Buffer.from(JSON.stringify(server(c))).toString("base64"));
  switch (app) {
    case "cursor":
      return `cursor://anysphere.cursor-deeplink/mcp/install?name=arroxy&config=${base64}`;
    case "lmstudio":
      return `lmstudio://add_mcp?name=arroxy&config=${base64}`;
    case "vscode":
    case "vscodium":
      return `${app}:mcp/install?${encodeURIComponent(JSON.stringify({ name: "arroxy", ...server(c) }))}`;
    case "kiro":
      return `https://kiro.dev/launch/mcp/add?name=arroxy&config=${encodeURIComponent(JSON.stringify(server(c)))}`;
  }
};

/**
 * Claude Desktop's one-click install file: an MCPB bundle (a zip holding
 * `manifest.json`, manifest version 0.3, github.com/modelcontextprotocol/mcpb)
 * that ships no server of its own but runs this install's command, so the
 * bundle stays right across updates as the shim does.  `version` is the
 * app's; `icon`, a PNG, is shown in Claude Desktop's list.
 */
export const hostBundle = (
  c: Runs,
  version: string,
  platform: NodeJS.Platform,
  icon?: Uint8Array,
): Buffer => {
  const manifest = {
    manifest_version: "0.3",
    name: "arroxy",
    display_name: "Arroxy",
    version,
    description:
      "Download video, audio and more from links, follow the downloads and find the files.",
    author: { name: "Arroxy" },
    ...(icon === undefined ? {} : { icon: "icon.png" }),
    server: { type: "binary", entry_point: c.command, mcp_config: server(c) },
    compatibility: { platforms: [platform] },
  };
  return zip([
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2)) },
    ...(icon === undefined ? [] : [{ name: "icon.png", data: icon }]),
  ]);
};

/**
 * What a person pastes into a coding agent (Claude Code, Codex, Grok
 * Build) for it to add this server to its own settings, in English, as
 * the MCP server's own text is: the entry and its command line, where
 * each named agent keeps its servers, and what to check and report.
 */
export const hostPrompt = (c: Runs, platform: NodeJS.Platform = process.platform): string => {
  return [
    "Add Arroxy's MCP server to your MCP settings, so you can use Arroxy, the downloader on this computer, through its tools.",
    "",
    'It is a local stdio server. Name it "arroxy" and start it with exactly this command, arguments and environment:',
    "",
    JSON.stringify(server(c), null, 2),
    "",
    `As one command line: ${hostLine(c, platform)}${Object.keys(c.env).length === 0 ? "" : ', with the variables in "env" set'}`,
    "",
    "1. Add it where you read MCP servers for this user, so it works in every project, in that place's own format: for example `claude mcp add-json --scope user` for Claude Code, `codex mcp add` for Codex, `~/.cursor/mcp.json` for Grok Build (formerly Cursor). If a server named arroxy is already there, replace it, and change nothing else.",
    "2. If you edited a file, check that it still parses.",
    "3. Tell me what you changed and in which file, and whether I need to restart you or reload your MCP servers.",
    "",
    "Leave the tools' permissions to me: `write` changes downloads and settings but never deletes, and `delete` can delete files, so I keep it asking.",
  ].join("\n");
};
