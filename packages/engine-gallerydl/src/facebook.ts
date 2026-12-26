// Facebook, for the gallery-dl adapter: what a link of the site names there,
// and what a post's own page says of the post.
//
// Arroxy reads that page itself since gallery-dl can't be asked what a post
// holds: it never says how many pictures there are, ends a set the same way
// whether it was the last one or one it couldn't get, and takes a post's set
// from the first one on the page, which for a post of one picture or a video
// is another post's, shown below it as a recent one (facebook.py,
// `parse_post_page`, 1.33.0-dev of 2026-10-31).
//
// The page's data is JSON in its `<script type="application/json">` blocks,
// as the site sent it signed out on 2026-12-26 for posts of a page, a person
// and a group: the post is the `node_v2` of one block's `data`, of
// `__typename` `Story`; every other post on the page sits under another name
// (`recent_posts`, `related_discussions_stories`).

// What a link names, as far as the adapter reads it.  `whole`: an album or a
// profile, whose end nothing tells signed out, so it is refused in words.
export type FacebookLink =
  | { readonly _tag: "post"; readonly id: string } // its number, or a `pfbid…`, of which a post has several
  | { readonly _tag: "photo"; readonly id: string }
  | { readonly _tag: "whole" }
  | { readonly _tag: "other" };

const POST_ID = /^(?:pfbid[A-Za-z0-9]+|\d+)$/;
const NUMBER = /^\d+$/;
// The tabs of a profile that list what it posted.
const TABS = /^(?:photos|photos_\w+|videos|reels|reels_tab|media)$/;
// First words of a path that name a part of the site and no profile.
const PLACES =
  /^(?:ads|business|checkpoint|events|friends|gaming|groups|hashtag|help|legal|live|login|marketplace|media|messages|notifications|pages|permalink|photo|plugins|policies|privacy|recover|reel|search|settings|share|sharer|stories|story|video|watch)$/;

// What `link` names at Facebook; undefined at any other site.  The core names
// the same links for their keys (sites.ts, `facebookNames`): a new form of a
// post's or a picture's link goes in both.
export const facebookLink = (link: string): FacebookLink | undefined => {
  if (!URL.canParse(link)) return undefined;
  const u = new URL(link);
  if (!/^https?:$/.test(u.protocol) || !/(?:^|\.)facebook\.com$/.test(u.hostname)) return undefined;
  const p = u.pathname.split("/").filter((s) => s !== "");
  const q = (name: string) => u.searchParams.get(name) ?? "";
  const first = p[0]?.replace(/\.php$/, "") ?? "";
  const story = q("story_fbid");
  if ((first === "permalink" || first === "story") && POST_ID.test(story))
    return { _tag: "post", id: story };
  const at = p.findIndex((s, i) => i > 0 && (s === "posts" || s === "permalink"));
  const post = at < 0 ? undefined : p.slice(at + 1).findLast((s) => POST_ID.test(s));
  if (post !== undefined) return { _tag: "post", id: post };
  if (first === "photo" && NUMBER.test(q("fbid"))) return { _tag: "photo", id: q("fbid") };
  if (p[1] === "photos") {
    const photo = p.slice(2).findLast((s) => NUMBER.test(s));
    if (photo !== undefined) return { _tag: "photo", id: photo };
  }
  if (first === "media" && p[1] === "set") {
    const set = /^pcb\.(.+)$/.exec(q("set"))?.[1];
    return set !== undefined && POST_ID.test(set) ? { _tag: "post", id: set } : { _tag: "whole" };
  }
  if (first === "profile") return { _tag: "whole" };
  const own = first === "people" ? p.slice(3) : p.slice(1);
  if (
    first !== "" &&
    !p[0]!.endsWith(".php") &&
    !PLACES.test(first) &&
    (own.length === 0 || TABS.test(own[0]!))
  )
    // A video among a profile's is that video, which no reader here takes.
    return own.slice(1).some((s) => NUMBER.test(s)) ? { _tag: "other" } : { _tag: "whole" };
  return { _tag: "other" };
};

export interface FacebookPost {
  readonly id: string; // its number
  readonly group?: string; // the group it is in
  readonly owner?: string; // its author's number, or a `pfbid…`
  readonly author?: string;
  readonly text?: string;
  readonly at?: number; // seconds since 1970
  readonly holds:
    | { readonly _tag: "nothing" } // text alone, or cards that lead elsewhere
    | { readonly _tag: "unknown" } // another post it shares, which holds none this reader knows
    | { readonly _tag: "photo"; readonly id: string }
    | { readonly _tag: "video"; readonly id: string }
    // `count` pictures and videos, `first` the first of them where it is a
    // picture; no `count` where the page no longer says it as it did.
    | {
        readonly _tag: "set";
        readonly set: string;
        readonly count?: number;
        readonly first?: string;
      };
}
// What a post's page says: the post; that the site shows nothing there, which
// it words alike for a removed post and one it keeps from this visitor
// (`closed`); its sign-in page (`sign_in`); or nothing this reader knows
// (`unread`).
export type FacebookPage =
  | { readonly _tag: "post"; readonly post: FacebookPost }
  | { readonly _tag: "closed" | "sign_in" | "unread" };

type Obj = { readonly [k: string]: unknown };
const obj = (v: unknown): Obj | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : undefined;
const arr = (v: unknown): ReadonlyArray<unknown> => (Array.isArray(v) ? v : []);
const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const number = (v: unknown) => (typeof v === "string" && NUMBER.test(v) ? v : undefined);
const id = (v: unknown) => (typeof v === "string" && POST_ID.test(v) ? v : undefined);
const path = (o: unknown, ...keys: ReadonlyArray<string>) =>
  keys.reduce<unknown>((at, k) => obj(at)?.[k], o);

// The `data` that holds the page's own post, anywhere in one block.
const dataOf = (v: unknown): Obj | undefined => {
  if (Array.isArray(v)) {
    for (const x of v) {
      const found = dataOf(x);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const o = obj(v);
  if (o === undefined) return undefined;
  const node = path(o, "data", "node_v2");
  if (path(node, "__typename") === "Story" && number(path(node, "post_id")) !== undefined)
    return obj(o["data"]);
  return dataOf(Object.values(o));
};

// A post that shares another holds what that one does.
const holdsOf = (story: Obj): FacebookPost["holds"] => {
  const own = attachedTo(story);
  const shared = obj(story["attached_story"]);
  if (own._tag !== "nothing" || shared === undefined) return own;
  const theirs = attachedTo(shared);
  return theirs._tag === "nothing" ? { _tag: "unknown" } : theirs;
};
const attachedTo = (story: Obj): FacebookPost["holds"] => {
  const attachment = arr(story["attachments"])[0];
  const kind = path(attachment, "media", "__typename");
  const media = number(path(attachment, "media", "id"));
  const styled = path(attachment, "styles", "attachment");
  const set = text(path(styled, "mediaset_token"));
  if (set !== undefined) {
    const count = path(styled, "all_subattachments", "count");
    return {
      _tag: "set",
      set,
      ...(typeof count === "number" && Number.isInteger(count) && count > 0 ? { count } : {}),
      ...(kind === "Photo" && media !== undefined ? { first: media } : {}),
    };
  }
  if (media !== undefined && kind === "Photo") return { _tag: "photo", id: media };
  if (media !== undefined && kind === "Video") return { _tag: "video", id: media };
  return { _tag: "nothing" };
};

// The video a post's link leads to at the site, whose posts of one video may
// be sent on to the video's own page.
export const facebookVideoAt = (link: string): string | undefined =>
  /^\/(?:[^/]+\/videos\/(?:[^/]+\/)?|reel\/)(\d+)\/?$/.exec(new URL(link).pathname)?.[1];

// Reads a post's page.
export const facebookPage = (page: string): FacebookPage => {
  for (const [, json] of page.matchAll(
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    if (!json!.includes('"node_v2"')) continue;
    let block: unknown;
    try {
      block = JSON.parse(json!);
    } catch {
      continue;
    }
    const data = dataOf(block);
    if (data === undefined) continue;
    const story = obj(data["node_v2"])!;
    const content = path(story, "comet_sections", "content", "story");
    const actor = arr(path(content, "actors"))[0];
    const group = number(path(data, "group", "id"));
    const owner = id(path(actor, "id"));
    const author = text(path(actor, "name"));
    const said = text(path(content, "message", "text"));
    const at = story["creation_time"];
    return {
      _tag: "post",
      post: {
        id: String(story["post_id"]),
        ...(group === undefined ? {} : { group }),
        ...(owner === undefined ? {} : { owner }),
        ...(author === undefined ? {} : { author }),
        ...(said === undefined ? {} : { text: said }),
        ...(typeof at === "number" ? { at } : {}),
        holds: holdsOf(story),
      },
    };
  }
  if (/"title":"This content isn(?:'|\\u2019|’)t available right now"/.test(page))
    return { _tag: "closed" };
  // Every page has the site's sign-in form's data; only the sign-in page, the
  // form itself.
  return { _tag: /\bid="login_form"/.test(page) ? "sign_in" : "unread" };
};
