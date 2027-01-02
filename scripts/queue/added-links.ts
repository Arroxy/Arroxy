// The links a branch or a stack would make public, for a person to answer for
// before it lands: only they can tell a made-up link from one that came out of
// someone's report or account.  public-scan.ts refuses what a program can tell.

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
 * Where people post, by host, each with the paths that are one post, video,
 * profile or message there.  A made-up address on such a site counts too, once
 * it has a real one's shape: no program can tell the two apart.
 */
const POSTS: ReadonlyArray<readonly [host: RegExp, path: RegExp]> = [
  [
    /(^|\.)youtube(-nocookie)?\.com$/,
    /^\/(watch\?(.*&)?v=|(shorts|live|embed)\/)[\w-]{11}(?![\w-])|^\/(@|c\/|user\/|channel\/UC)./,
  ],
  [/^youtu\.be$/, /^\/[\w-]{11}(?![\w-])/],
  [/(^|\.)(x|twitter)\.com$/, /^\/(\w+\/status|i\/spaces)\/\w+/],
  [/(^|\.)(instagram|threads)\.(com|net)$/, /^\/(p|reels?|tv|stories|[\w.@]+\/(p|post|reel))\/./],
  [/(^|\.)tiktok\.com$/, /^\/(@|t\/|v\/)./],
  [/(^|\.)(facebook\.com|fb\.watch)$/, /./],
  [/(^|\.)reddit\.com$/, /^\/(r\/\w+\/(comments|s)|u|user)\/./],
  [/^redd\.it$/, /./],
  [/(^|\.)vimeo\.com$/, /^\/(video\/)?\d{5,}/],
  [/(^|\.)twitch\.tv$/, /^\/(videos\/\d|\w+\/(clip|v)\/.)/],
  [/(^|\.)dailymotion\.com$|^dai\.ly$/, /^\/(video\/)?x\w{5,}/],
  [/(^|\.)bilibili\.com$|^b23\.tv$/, /^\/(video\/)?(BV|av)\w+/i],
  [/(^|\.)soundcloud\.com$/, /^\/[\w-]+\/[\w-]+/],
  [
    /(^|\.)(tumblr\.com|pinterest\.[a-z.]+|pin\.it|flickr\.com|linkedin\.com|patreon\.com|snapchat\.com)$/,
    /^\/[^/?#]+\/./,
  ],
  [/^(t\.me|telegram\.me|discord\.gg)$/, /./],
  [/(^|\.)discord(app)?\.com$/, /^\/(channels|invite|attachments)\/./],
  [/(^|\.)bsky\.app$/, /^\/profile\/./],
  // Any Mastodon server's, whatever its host.
  [/./, /^\/@[\w.]+(@[\w.-]+)?\/\d{6,}/],
];

const isPost = (link: string): boolean => {
  const url = URL.parse(link);
  if (url === null) return false;
  const path = `${url.pathname}${url.search}`;
  return path !== "/" && POSTS.some(([host, at]) => host.test(url.hostname) && at.test(path));
};

/** The lines with a link in the files of `rev`. */
const linkLines = (cwd: string, rev: string): string => {
  try {
    return git(["grep", "--no-color", "-hIiE", "https?://", rev, "--", ":/"], cwd);
  } catch (e) {
    // git grep's word for no match; it says anything else on stderr.
    const { status, stderr } = e as { readonly status?: number; readonly stderr?: string };
    if (status === 1 && stderr === "") return "";
    throw e;
  }
};

/** A link commits add: `where` is `<file>:<line>` or `message of <commit>`. */
export interface NewLink {
  readonly link: string;
  readonly where: string;
  /** Someone's own post or page, as far as a program can tell: no answer lets it in. */
  readonly never?: true;
}

/**
 * Each link the commits of `base..tip` add, in a message or a line, with where
 * it is first added, though a later commit takes it out: a push publishes each
 * commit.  Not those to a host that is no one's, nor those the files of `base`
 * already hold.  Unseen go a link written without `http`, one with its slashes
 * escaped or percent-encoded, and one inside a binary file.
 */
export const newLinks = (cwd: string, base: string, tip: string): ReadonlyArray<NewLink> => {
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
    add(head.slice(nl), `message of ${head.slice(0, nl)}`);
    let path = "";
    let line = 0;
    for (const l of diff.split("\n")) {
      const hunk = /^@@ -\S+ \+(\d+)/.exec(l);
      if (hunk !== null) line = Number(hunk[1]);
      else if (l.startsWith("+++ b/")) path = l.slice(6);
      else if (l.startsWith("+")) add(l.slice(1), `${path}:${line++}`);
    }
  }
  if (added.size === 0) return [];
  const held = new Set(linksIn(linkLines(cwd, base)));
  return [...added]
    .filter(([link]) => !held.has(link))
    .map(([link, where]) => ({ link, where, ...(isPost(link) ? { never: true as const } : {}) }));
};
