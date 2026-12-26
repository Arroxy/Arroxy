// The links a stack would make public, for a person to read before a push to
// GitHub: only they can tell a made-up link from one that came out of
// someone's report or account.  It refuses nothing; public-scan.ts does.

import { git } from "../git.ts";

/** A link ends where another begins: the two may have different hosts. */
const LINK = /https?:\/\/(?:(?!https?:\/\/)[^\s"'`<>\\|])+/gi;

/** The links in `text`, each without the punctuation of the sentence it ends. */
const linksIn = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(LINK)].map((m) => m[0].replace(/[.,;:!?*)\]}]+$/, ""));

/** Hosts that are no one's (RFC 2606, RFC 6761): the examples' and the fixture sites'. */
const NO_ONES =
  /^https?:\/\/(?:[^/?#@]*@)?(?:127\.[\d.]+|\[::1\]|(?:[^/?#:]+\.)?(?:test|example|invalid|localhost|example\.(?:com|net|org)))(?:[:/?#]|$)/i;

/**
 * Each link the commits of `base..tip` add, in a message or a line, as
 * `<link>  (<where it is first added>)`, though a later commit takes it out:
 * a push publishes each commit.  Not those to a host that is no one's, nor
 * those the files of `base` already hold.  Unseen go a link written without
 * `http`, one with its slashes escaped or percent-encoded, and one inside a
 * binary file.
 */
export const addedLinks = (cwd: string, base: string, tip: string): ReadonlyArray<string> => {
  const added = new Map<string, string>();
  const log = git(
    [
      "-c",
      "core.quotePath=false",
      "log",
      "--reverse",
      "--format=%x00%h%n%B%x00",
      "-p",
      "-U0",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      `${base}..${tip}`,
    ],
    cwd,
  );
  const parts = log.split("\0").slice(1);
  for (let i = 0; i < parts.length; i += 2) {
    const [head = "", diff = ""] = parts.slice(i, i + 2);
    const nl = head.indexOf("\n");
    const add = (text: string, where: string) => {
      for (const l of linksIn(text)) if (!NO_ONES.test(l) && !added.has(l)) added.set(l, where);
    };
    add(head.slice(nl), `${head.slice(0, nl)}'s message`);
    let path = "";
    for (const line of diff.split("\n")) {
      if (line.startsWith("+++ b/")) path = line.slice(6);
      else if (line.startsWith("+")) add(line, path);
    }
  }
  if (added.size === 0) return [];
  const held = new Set(
    linksIn(git(["grep", "--no-color", "-hIiE", "https?://", base, "--", ":/"], cwd)),
  );
  return [...added].flatMap(([l, where]) => (held.has(l) ? [] : [`${l}  (${where})`]));
};
