// Which server a path is on by the server's own address, `\\server\share`:
// Windows signs in to one with the person's account at the first look at such
// a path, so an AI agent names only a server they use already (front.ts,
// `serversAsked`).  A mapped drive's letter names none: the person mapped it.

import { win32 } from "node:path";

// The server `p` is on as written, in lower case, whichever way its
// separators lean; none for a path on this computer, WSL's two names among
// them.  A path of Windows' device names that is no plain drive's is a server
// of its own, by its whole text: some of those lead to one, and none is a
// folder a person names.  Those names start with `\\?\`, `\\.\` or `\??\`.
const serverOf = (p: string): string | undefined => {
  const w = p.replace(/\//g, "\\").toLowerCase();
  const device = /^(?:\\\\[?.]|\\+\?\?)\\+(.*)$/s.exec(w)?.[1];
  const shared =
    device === undefined ? /^\\{2,}(.+)$/s.exec(w)?.[1] : /^unc\\+(.+)$/s.exec(device)?.[1];
  if (shared === undefined)
    return device === undefined || /^([a-z]:|volume\{[0-9a-f-]+\})(\\(?!\.\.)[^\\]*)*$/.test(device)
      ? undefined
      : w;
  const name = shared.split("\\")[0]!;
  return name === "wsl$" || name === "wsl.localhost" ? undefined : name;
};

/**
 * The servers `paths` are on by their addresses, each once.  A path counts as
 * written and as Node cleans it, which joining a name to it does: `.` and `..`
 * can hide a server from either reading.
 */
export const serversOf = (paths: Iterable<string>): Set<string> =>
  new Set(
    [...paths]
      .flatMap((p) => [serverOf(p), serverOf(win32.normalize(p))])
      .filter((s) => s !== undefined),
  );
