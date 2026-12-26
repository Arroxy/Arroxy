// The Agents screen's Add to an app: opens an agent app at its own prompt
// to add Arroxy's MCP server, which the app confirms, so Arroxy never
// writes another app's settings.  Grok Build (id `cursor`), VS Code, VSCodium, LM Studio and Kiro take a
// link (Kiro's a web page on kiro.dev, which opens Kiro, so a browser
// opening is all `no_app` can tell); Claude Desktop an MCPB install file,
// written to the shell's folder at each use, so it runs the command as it
// stands, and opened.  Nothing is handed to the OS where no app takes it:
// an OS with no app for a link or a file says so in a box of its own, as
// macOS's "no application set to open", or says nothing, as Linux's
// xdg-open, whose refusal Electron resolves as a success.  Electron asks
// no OS which app opens a kind of file, so Claude Desktop is looked for by
// its `claude:` links, which it takes on every OS (Anthropic's "Open
// Claude Desktop with a link").

import * as fs from "node:fs";
import * as path from "node:path";
import type { AddedTo, AgentApp } from "@arroxy/client/bridge";
import { type HostCommand, hostBundle, hostLink } from "@arroxy/os/hostCommand";

/** What adding needs of the app: Electron's answers unless a test gives them. */
export interface AppsHost {
  // The shell's folder, which holds the install file.
  readonly folder: string;
  readonly platform: NodeJS.Platform;
  // The app's version and its icon, a PNG, for the install file.
  readonly version: string;
  readonly icon?: string;
  // False when no app on this computer takes links of `url`'s scheme; true
  // when one does, or where the host can't tell and the OS's opener decides.
  readonly takes: (url: string) => boolean;
  // Opens a link in the app that takes its scheme, and a file in the app
  // that opens its kind, each answering false when the OS says no app took
  // it; an OS may answer true for one no app took, which is why `takes`
  // comes first.
  readonly open: {
    readonly link: (url: string) => Promise<boolean>;
    readonly file: (file: string) => Promise<boolean>;
  };
}

/** Adds the server `c` starts to `app`, saying whether an app opened. */
export const addTo = async (c: HostCommand, app: AgentApp, h: AppsHost): Promise<AddedTo> => {
  if (c._tag === "unsupported") return c;
  const link = app === "claude" ? "claude://" : hostLink(c, app);
  if (!h.takes(link)) return { _tag: "no_app" };
  if (app !== "claude") return (await h.open.link(link)) ? { _tag: "opened" } : { _tag: "no_app" };
  const icon =
    h.icon === undefined ? undefined : await fs.promises.readFile(h.icon).catch(() => undefined);
  const file = path.join(h.folder, "Arroxy.mcpb");
  await fs.promises.mkdir(h.folder, { recursive: true });
  await fs.promises.writeFile(file, hostBundle(c, h.version, h.platform, icon));
  return (await h.open.file(file)) ? { _tag: "opened" } : { _tag: "no_app" };
};
