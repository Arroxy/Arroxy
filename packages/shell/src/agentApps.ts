// The Agents screen's Add to an app: opens an agent app at its own prompt
// to add Arroxy's MCP server, which the app confirms, so Arroxy never
// writes another app's settings.  Grok Build (id `cursor`), VS Code, LM Studio and Kiro take a
// link (Kiro's a web page on kiro.dev, which opens Kiro, so a browser
// opening is all `no_app` can tell); Claude Desktop an MCPB install file,
// written to the shell's folder at each use, so it runs the command as it
// stands, and opened.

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
  // Opens a link in the app that takes its scheme, and a file in the app
  // that opens its kind, each answering whether an app took it.
  readonly open: {
    readonly link: (url: string) => Promise<boolean>;
    readonly file: (file: string) => Promise<boolean>;
  };
}

/** Adds the server `c` starts to `app`, saying whether an app opened. */
export const addTo = async (c: HostCommand, app: AgentApp, h: AppsHost): Promise<AddedTo> => {
  if (c._tag === "unsupported") return c;
  if (app !== "claude")
    return (await h.open.link(hostLink(c, app))) ? { _tag: "opened" } : { _tag: "no_app" };
  const icon =
    h.icon === undefined ? undefined : await fs.promises.readFile(h.icon).catch(() => undefined);
  const file = path.join(h.folder, "Arroxy.mcpb");
  await fs.promises.mkdir(h.folder, { recursive: true });
  await fs.promises.writeFile(file, hostBundle(c, h.version, h.platform, icon));
  return (await h.open.file(file)) ? { _tag: "opened" } : { _tag: "no_app" };
};
