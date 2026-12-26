// A Facebook post's or picture's look-up and download, with a stand-in for
// gallery-dl and for the site.  The post's page is hand-written, cut down to
// what the reader takes, after the pages Facebook sent signed out on
// 2026-12-26 for posts of a page, a person and a group; gallery-dl's lines
// after what its 1.33.0-dev of 2026-10-31 printed for them that day, an error's
// after 1.32.23's own code.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, type Scope, Sink, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { givenLinks } from "@arroxy/dev/givenLinks";
import type { Progress } from "@arroxy/engine/downloader";
import { type Json, type Run, Spawner } from "@arroxy/engine/values";
import { gallerydl } from "../src/gallerydl.ts";

const story = (id: string, attachments: ReadonlyArray<unknown>, text?: string) => ({
  __typename: "Story",
  post_id: id,
  creation_time: 1_790_000_000,
  attachments,
  comet_sections: {
    content: {
      story: {
        actors: [{ __typename: "User", id: "100", name: "Tide Museum" }],
        message: text === undefined ? null : { text },
      },
    },
  },
});
const album = (post: string, count: unknown, first: string) => ({
  media: { __typename: "Photo", id: first },
  styles: {
    attachment: {
      mediaset_token: `pcb.${post}`,
      all_subattachments: { count, nodes: [{ media: { __typename: "Photo", id: first } }] },
    },
  },
});
const alone = (kind: "Photo" | "Video", id: string) => ({
  media: { __typename: kind, id },
  styles: { attachment: { media: { __typename: kind, id } } },
});
const block = (data: unknown) =>
  `<script type="application/json" data-sjs>${JSON.stringify({
    require: [["ScheduledServerJS", { __bbox: { result: { data } } }]],
  })}</script>`;
// A post's page, with an album of another post below it, as the site shows
// its author's recent posts.
const pageOf = (own: unknown, group?: string) =>
  `<html><title>Tide Museum</title>${block({
    profile_logged_out_permalink_cards: [
      { recent_posts: [story("900", [album("900", 2, "901")], "Another post")] },
    ],
  })}${block({ ...(group === undefined ? {} : { group: { id: group } }), node_v2: own })}</html>`;

// What gallery-dl prints for the set's pictures `ids`, each naming the next
// and the last one `next`; a gap in `ids` is one it left out.
const pictures = (
  ids: ReadonlyArray<string | undefined>,
  next = "",
  date = "2026-09-21 14:13:20",
) =>
  ids.flatMap((id, i) => {
    if (id === undefined) return [];
    const k = {
      category: "facebook",
      subcategory: "set",
      id,
      num: 1 + i,
      caption: "",
      title: "Photos from Tide Museum's post",
      username: "Tide Museum",
      date,
      filename: `${id}_n`,
      extension: "jpg",
      next_photo_id: ids.slice(i + 1).find((x) => x !== undefined) ?? next,
    };
    return [
      [2, k],
      [3, `https://scontent.example/${id}_n.jpg?oe=7FFFFFFF`, k],
    ];
  });

// How gallery-dl ends where Facebook sends it to the sign-in page.
const atSignIn = [
  [-1, { error: "AuthRequired", message: "You must be logged in to continue viewing images." }],
];

type Answer = { readonly status?: number; readonly body?: string; readonly to?: string };
const post = "https://www.facebook.com/tidemuseum/posts/pfbid0Abc";

// Looks `link` up, or downloads `picks` of what a look-up gave: `site`
// answers Arroxy's own requests, and `tool` says what gallery-dl prints for a
// link, or the error it ends with.
const running = <A, E>(
  o: {
    readonly quiet?: boolean; // as before 1.32.23
    readonly site?: (url: string) => Answer;
    readonly tool?: (link: string) => ReadonlyArray<unknown>;
    readonly cookies?: NonNullable<Run["cookies"]>;
  },
  use: (
    inst: Effect.Success<ReturnType<typeof gallerydl.open>>,
    run: Run,
    shown: Array<Progress>,
  ) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const calls: Array<{
      readonly args: ReadonlyArray<string>;
      readonly links: ReadonlyArray<string>;
    }> = [];
    const shown: Array<Progress> = [];
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-fb-"));
    const run: Run = {
      tools: {
        "gallery-dl": {
          tool: "gallery-dl",
          version: "2026.10.31",
          dir: "/t",
          files: { "gallery-dl": "/t/g" },
        },
      },
      http: HttpClient.make((request) =>
        Effect.sync(() => {
          asked.push(request.url);
          const { status = 200, body = "", to } = o.site?.(request.url) ?? {};
          return HttpClientResponse.fromWeb(
            request,
            new Response(body, {
              status: to === undefined ? status : 302,
              headers: to === undefined ? {} : { location: to },
            }),
          );
        }),
      ),
      ...(o.cookies === undefined ? {} : { cookies: o.cookies }),
      cacheDir: "/c",
      scratch,
      spacing: { get: Effect.succeed(undefined), changes: Stream.empty },
      rate: { get: Effect.succeed(undefined), changes: Stream.empty },
    };
    const spawner = Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const args = givenLinks(c.args, "--input-file");
          // The file's lines stand after the arguments but the two that name it.
          const links = args.slice(c.args.length - 2);
          calls.push({ args, links });
          const out = o.tool?.(links.join("\n")) ?? [];
          // Without JSON lines it prints one array, its error last, which
          // before 1.32.23 the lines leave out (gallerydl.ts, the header's facts).
          const lines = args.includes("--Print")
            ? (out as ReadonlyArray<string>)
            : args.includes("output.jsonl=true")
              ? out
                  .filter((m) => o.quiet !== true || (m as ReadonlyArray<unknown>)[0] !== -1)
                  .map((m) => JSON.stringify(m))
              : JSON.stringify(out, null, 2).split("\n");
          return {
            stdin: Sink.drain,
            stdout: Stream.fromIterable(lines),
            stderr: Stream.make("[gallery-dl][debug] Starting DataJob for 'the link'"),
            exit: Effect.succeed(0),
          };
        }),
    });
    const going = yield* Effect.forkChild(
      Effect.flatMap(
        gallerydl.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } }),
        (inst) => use(inst, run, shown),
      ).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
        Effect.result,
      ),
    );
    // Its waits come between writes to the disk, which the test's clock doesn't
    // see: each passes once the turn that began it is over.
    const passing = yield* Effect.forkChild(
      Effect.forever(
        Effect.andThen(
          TestClock.adjust("1 minute"),
          Effect.promise(() => new Promise((r) => setImmediate(r))),
        ),
      ),
    );
    const result = yield* Fiber.join(going);
    yield* Fiber.interrupt(passing);
    fs.rmSync(scratch, { recursive: true, force: true });
    return { result, asked, calls, shown };
  });
const looked = (link: string, o: Parameters<typeof running>[0]) =>
  Effect.map(
    running(o, (inst, run, shown) =>
      inst.probe({
        link,
        walk: { filters: [] },
        run,
        report: {
          progress: (p) => Effect.sync(() => void shown.push(p)),
          notice: () => Effect.void,
          strategy: () => Effect.void,
          waiting: () => Effect.void,
          requests: () => Effect.void,
          list: () => Effect.void,
          entries: () => Effect.succeed("more" as const),
        },
      }),
    ),
    (r) => ({
      ...r,
      offer:
        r.result._tag === "Success" && r.result.success._tag === "probed"
          ? r.result.success.probed.offer
          : undefined,
      data:
        r.result._tag === "Success" && r.result.success._tag === "probed"
          ? r.result.success.probed.data
          : null,
      failure: r.result._tag === "Failure" ? r.result.failure : undefined,
    }),
  );

it.effect(
  "a post's look-up takes its own pictures, none of a recent post's below it, by the post's number and its text, and says how many it has read",
  () =>
    Effect.gen(function* () {
      const w = yield* looked(post, {
        site: () => ({ body: pageOf(story("12", [album("12", 3, "1")], "High tide\nat noon")) }),
        tool: () => pictures(["1", "2", "3"]),
      });
      expect(w.calls.map((c) => c.args.at(-1))).toEqual([
        "https://www.facebook.com/photo/?fbid=1&set=pcb.12&setextract",
      ]);
      expect(w.offer).toMatchObject({
        link: "https://www.facebook.com/100/posts/12",
        catalog: { title: "High tide", uploader: "Tide Museum", date: "2026-09-21" },
        description: "High tide\nat noon",
      });
      expect(w.offer!.parts.map((p) => p.id)).toEqual(["image:1", "image:2", "image:3"]);
      expect(w.offer).not.toHaveProperty("skipped");
      expect(w.offer).not.toHaveProperty("uncounted");
      expect(w.shown.at(-1)).toEqual({ done: 3, total: 3, unit: "entries" });
    }),
);

it.effect(
  "a look-up Facebook stops with its sign-in page halfway through a post fails with the network's limit, or signed in with a refusal, and is no whole post",
  () =>
    Effect.gen(function* () {
      const w = yield* looked(post, {
        site: () => ({ body: pageOf(story("12", [album("12", 5, "1")])) }),
        tool: (link) => (link.includes("fbid=1&") ? pictures(["1", "2"], "3") : atSignIn),
      });
      expect(w.calls[1]!.args.at(-1)).toContain("fbid=3&");
      expect(w.failure).toMatchObject({
        class: { _tag: "downloader", why: "turned_away", limit: true },
      });
      // With an account it is the account Facebook no longer knows.
      const account = yield* looked(post, {
        site: () => ({ to: "https://www.facebook.com/login/?next=x" }),
        cookies: { file: "/s/cookies.txt" },
      });
      expect(account.failure).toMatchObject({ class: { _tag: "downloader", why: "refused" } });
    }),
);

it.effect(
  "a post's pictures that didn't come are left out by their places in the post, and none it has or of another post stands in for one",
  () =>
    Effect.gen(function* () {
      const site = () => ({ body: pageOf(story("12", [album("12", 5, "1")])) });
      const missed = yield* looked(post, {
        site,
        tool: () => pictures(["1", undefined, "3"], "1"),
      });
      expect(missed.offer!.parts).toHaveLength(2);
      expect(missed.offer!.skipped).toEqual(["#2", "#4", "#5"]);
      // Past a video it goes on to another post's, as nothing names the next.
      const strayed = yield* looked(post, {
        site,
        tool: () => [
          ...pictures(["1", "2"], "901"),
          ...pictures([undefined, undefined, "901"], "902", "2026-09-20 08:00:00"),
        ],
      });
      expect(strayed.offer!.parts).toHaveLength(2);
      expect(strayed.offer!.skipped).toEqual(["#3", "#4", "#5"]);
      expect(strayed.calls).toHaveLength(1);
      // One lost answer among them costs none of those that came.
      for (const quiet of [false, true]) {
        const lost = yield* looked(post, {
          quiet,
          site,
          tool: (link) =>
            link.includes("fbid=3&")
              ? pictures(["3", "4", "5"])
              : [
                  ...pictures(["1", "2"], "3"),
                  [-1, { error: "HttpError", message: "'503 Service Unavailable' for 'x'" }],
                ],
        });
        expect(lost.offer!.parts).toHaveLength(5);
        expect(lost.offer!.skipped).toBeUndefined();
      }
    }),
);

it.effect("a post of one picture and a link to that picture are one item", () =>
  Effect.gen(function* () {
    const tool = () =>
      pictures(["7"]).map(([type, ...rest]) =>
        type === 3
          ? [type, rest[0], { ...(rest[1] as object), caption: "Low tide" }]
          : [type, ...rest],
      );
    const byPost = yield* looked(post, {
      site: () => ({ body: pageOf(story("12", [alone("Photo", "7")], "Low tide"), "55") }),
      tool,
    });
    const byPhoto = yield* looked("https://www.facebook.com/photo.php?fbid=7&set=a.3&type=3", {
      tool,
    });
    expect(byPhoto.asked).toEqual([]);
    for (const w of [byPost, byPhoto])
      expect(w.offer).toMatchObject({
        link: "https://www.facebook.com/photo/?fbid=7",
        catalog: { title: "Low tide", uploader: "Tide Museum" },
        parts: [{ id: "image:1" }],
      });
  }),
);

it.effect("a post's video goes on to yt-dlp by the video's own page", () =>
  Effect.gen(function* () {
    for (const answer of [
      { body: pageOf(story("12", [alone("Video", "77")], "Waves")) },
      { to: "https://www.facebook.com/tidemuseum/videos/waves/77/" },
    ]) {
      const w = yield* looked(post, { site: () => answer });
      expect(w.calls).toEqual([]);
      expect(w.offer!.handOff).toEqual({
        link: "https://www.facebook.com/watch/?v=77",
        id: "77",
      });
    }
  }),
);

const closed = `<script type="application/json">{"title":"This content isn't available right now"}</script>`;
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "has text alone",
    post,
    { body: pageOf(story("12", [], "Words")) },
    "no_files",
    { _tag: "final" },
  ],
  [
    "is removed or closed to this visitor",
    post,
    { body: closed },
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "is hidden behind the site's sign-in page",
    post,
    { to: "https://www.facebook.com/login/?next=x" },
    "sign_in",
    { _tag: "downloader", why: "turned_away", limit: true },
  ],
  [
    "is a whole album",
    "https://www.facebook.com/media/set/?set=a.5&type=3",
    {},
    "whole_page_not_yet",
    { _tag: "final" },
  ],
  [
    "is a whole profile",
    "https://www.facebook.com/tidemuseum/photos",
    {},
    "whole_page_not_yet",
    { _tag: "final" },
  ],
] as const)("a Facebook link that %s says so, with no picture taken", ([, link, site, code, why]) =>
  Effect.gen(function* () {
    const w = yield* looked(link, { site: () => site });
    expect(w.failure).toMatchObject({ code, class: why });
    expect(w.calls).toEqual([]);
  }),
);

it.effect(
  "a post whose page Arroxy can't read any more is taken by the set its own link names, as one it couldn't count",
  () =>
    Effect.gen(function* () {
      const w = yield* looked(post, {
        site: () => ({ body: "<html>made anew</html>" }),
        tool: () => pictures(["1", "2"], "1"),
      });
      expect(w.calls[0]!.args.at(-1)).toBe("https://www.facebook.com/media/set/?set=pcb.pfbid0Abc");
      expect(w.offer).toMatchObject({ link: post, uncounted: true });
      expect(w.offer!.parts).toHaveLength(2);
      for (const quiet of [false, true]) {
        const cut = yield* looked(post, {
          quiet,
          site: () => ({ body: "<html>made anew</html>" }),
          tool: (link) =>
            link.includes("fbid=3&") ? atSignIn : [...pictures(["1", "2"], "3"), ...atSignIn],
        });
        expect(cut.failure).toMatchObject({ class: { why: "turned_away", limit: true } });
      }
    }),
);

it.effect(
  "a post's download takes the picked pictures by their addresses, asking no page again, and each is one address to gallery-dl whatever the page wrote",
  () =>
    Effect.gen(function* () {
      // In a file of links, gallery-dl reads a line that begins with `-` as an
      // option and cuts one at a space before a `#`.
      const written: Record<string, (url: string) => string> = {
        "1_n": (url) => `${url}&a=b #c\n-skip=false`,
        "2_n": () => "-skip=false",
      };
      const { data, offer } = yield* looked(post, {
        site: () => ({ body: pageOf(story("12", [album("12", 3, "1")])) }),
        tool: () =>
          pictures(["1", "2", "3"]).map((m) => {
            const [type, url, k] = m as [number, string, { readonly filename: string }];
            return type === 3 ? [type, written[k.filename]?.(url) ?? url, k] : m;
          }),
      });
      expect(offer!.skipped).toEqual(["#2"]);
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-fb-files-"));
      const w = yield* running(
        {
          tool: (input) =>
            (input as string).split("\n").flatMap((url) => {
              const name = path.basename(new URL(url).pathname, ".jpg");
              const file = path.join(folder, `${name}.jpg`);
              fs.writeFileSync(file, "x");
              return [`@@arroxy-file:${name}`, file];
            }),
        },
        (inst, run) =>
          inst.fetch({
            data: data as Json,
            picks: ["1", "3"].map((n) => ({ format: n, parts: [`image:${n}`] })),
            folder,
            run,
            ending: Effect.never,
            report: {
              progress: () => Effect.void,
              notice: () => Effect.void,
              strategy: () => Effect.void,
            },
          }),
      );
      expect(w.result).toMatchObject({
        _tag: "Success",
        success: [
          { parts: ["image:1"], path: path.join(folder, "1_n.jpg") },
          { parts: ["image:3"], path: path.join(folder, "3_n.jpg") },
        ],
      });
      expect(w.calls[0]!.links).toEqual([
        "https://scontent.example/1_n.jpg?oe=7FFFFFFF&a=b%20#c-skip=false",
        "https://scontent.example/3_n.jpg?oe=7FFFFFFF",
      ]);
      expect(w.asked).toEqual([]);
      expect(w.calls.flatMap((c) => c.args).filter((a) => a.includes("facebook.com"))).toEqual([]);
      fs.rmSync(folder, { recursive: true, force: true });
    }),
);
