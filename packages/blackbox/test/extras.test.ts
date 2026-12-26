// What a download takes beside its media, as clients see it: subtitles as
// files of their own, the thumbnail, the description and NFO, SponsorBlock's
// segments and a section, each in a step of its own, and an extra that
// fails or is held never costing the video (ARCHITECTURE.md, Failures, "A
// task's main output is required").  A daemon of its own, with no tools: a
// video gets as far as its Media pass, which fails `no_tool_for_platform`,
// so these journeys deliver what needs no pass (a subtitles-only task, a
// document's extras, a JPEG thumbnail copied as it is) and assert what a
// video's steps did up to its pass; extras.tools.test.ts delivers video.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// A document with a description and a JPEG thumbnail: delivered as served,
// its extras made with no tool.
const jpeg = fixture.subtitled().thumbnails![0]!;
const paper = {
  ...fixture.item("paper"),
  description: "A paper about shelves.\r\nWith notes.",
  thumbnails: [jpeg],
};
const items = [
  paper,
  ...["subs", "folder", "asked", "only", "cool", "marked", "cut", "none", "down", "part"].map(
    (id) => fixture.subtitled(id),
  ),
];
let site: fixture.Site;
let daemon: Daemon;
let data: string;

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const get = (ref: Obj) => call("get", { ref });
const edit = (ref: Obj, patch: Obj) =>
  Effect.map(call("edit", { batch: [{ ref, patch }] }), (r) => r["results"][0] as Obj);
const link = (id: string) => ({ _tag: "link", url: fixture.link(id) });
const settled = (task: Obj) =>
  Effect.flatMap(call("wait", { ref: task }), () => get(task)) as Effect.Effect<Obj>;
// The task's record once it satisfies `pred`, from its watch: an event,
// never a guess at how long it takes.
const until = (task: Obj, pred: (r: Obj) => boolean) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "record"),
        Stream.map((e) => (e as Obj)["record"] as Obj),
        Stream.filter(pred),
        Stream.runHead,
      ),
    ),
  ).pipe(Effect.map((o) => (o._tag === "Some" ? o.value : {}))) as Effect.Effect<Obj>;
const add = (id: string, choices: Obj, more: Obj = {}) =>
  Effect.gen(function* () {
    const out = tempFolder("out");
    const added = yield* call("add", {
      inputs: [link(id)],
      choices: { folder: out, ...choices },
      ...more,
    });
    return { task: added["tasks"][0].ref as Obj, out };
  });
// Every file under `folder`, by its path from it, work folders aside.
const tree = (folder: string): ReadonlyArray<string> =>
  (fs.readdirSync(folder, { recursive: true }) as Array<string>)
    .filter((f) => !f.includes(".arroxy-") && fs.statSync(path.join(folder, f)).isFile())
    .sort();
const stepsOf = (rec: Obj) =>
  (rec["steps"] as ReadonlyArray<Obj>).map((s) => [s["kind"], s["outputs"], s["state"]]);
const noticeOf = (rec: Obj, code: string) =>
  (rec["notices"] as ReadonlyArray<Obj>).find((n) => n["code"] === code);
const requested = (prefix: string) => site.requests.filter((r) => r.startsWith(prefix));

beforeAll(async () => {
  site = await fixture.start(items);
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    edit({ _tag: "setting", key: "route" }, { value: { _tag: "proxy", url: site.proxy } }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("subtitles as files of their own", () => {
  it.live(
    "takes uploaded tracks first, each language once and never machine-translated, as SRT, and a search finds the video by what they say",
    () =>
      Effect.gen(function* () {
        const { task, out } = yield* add("subs", {
          kind: "subtitles",
          "subtitles.languages": ["en", "de", "fr"],
        });
        const rec = yield* settled(task);
        expect(rec["state"]["_tag"]).toBe("done");
        // English uploaded, not its automatic captions; German, its styles
        // dropped in SRT; French only as a machine translation: missing.
        expect(tree(out)).toEqual(["Fixture subs [subs].de.srt", "Fixture subs [subs].en.srt"]);
        expect(fs.readFileSync(path.join(out, "Fixture subs [subs].en.srt"), "utf8")).toContain(
          "Measure twice, cut once.",
        );
        expect(noticeOf(rec, "subtitles_missing")).toMatchObject({ params: { languages: ["fr"] } });
        expect(noticeOf(rec, "styles_dropped")).toMatchObject({
          params: { container: "srt", language: "de" },
        });
        expect(requested("GET /item/subs/subtitle/fr-asr")).toEqual([]);
        expect(requested("GET /item/subs/subtitle/en-asr")).toEqual([]);
        expect(requested("GET /item/subs/file")).toEqual([]);
        expect(stepsOf(rec)).toEqual([
          ["probe", [], "done"],
          ["fetch", ["media"], "done"],
          ["pass", ["media"], "done"],
          // Their text is kept too, which makes no file.
          ["pass", ["transcript"], "done"],
          ["deliver", ["media", "transcript"], "done"],
        ]);
        expect(
          (rec["outputs"] as ReadonlyArray<Obj>)
            .filter((o) => o["output"] === "media")
            .map((o) => [o["part"], o["language"], o["state"]]),
        ).toEqual([
          ["subtitle:en", "en", "delivered"],
          ["subtitle:de", "de", "delivered"],
        ]);
        const said = yield* call("find", { of: { _tag: "result", where: { text: "cut once" } } });
        expect(said["records"]).toContainEqual(
          expect.objectContaining({ ref: rec["result"]["ref"], hits: expect.anything() }),
        );
      }),
  );

  it.live("puts automatic captions in a subtitles folder when asked for them", () =>
    Effect.gen(function* () {
      const { task, out } = yield* add("folder", {
        kind: "subtitles",
        "subtitles.languages": ["en"],
        "subtitles.sources": "automatic",
        "subtitles.place": "folder",
        "subtitles.format": "vtt",
      });
      const rec = yield* settled(task);
      expect(rec["state"]["_tag"]).toBe("done");
      expect(tree(out)).toEqual([path.join("subtitles", "Fixture folder [folder].en-x-auto.vtt")]);
    }),
  );

  it.live("fails a subtitles-only task with none in its languages, and takes those offered", () =>
    Effect.gen(function* () {
      const { task, out } = yield* add("asked", {
        kind: "subtitles",
        "subtitles.languages": ["ja"],
      });
      const failed = yield* settled(task);
      expect(failed["state"]["_tag"]).toBe("failed");
      // The machine translation never counts as offered.
      expect(failed["state"]["failure"]).toMatchObject({
        code: "subtitles_missing",
        params: { offered: ["de", "en"] },
      });
      const take = (failed["state"]["failure"]["actions"] as ReadonlyArray<Obj>).find(
        (a) => a["code"] === "take_languages",
      )!;
      expect(take["params"]).toEqual({ languages: ["de", "en"] });
      yield* send(take);
      const done = yield* settled(task);
      expect(done["state"]["_tag"]).toBe("done");
      expect(tree(out)).toEqual(["Fixture asked [asked].de.srt", "Fixture asked [asked].en.srt"]);
    }),
  );

  it.live("are what the Subtitles only built-in downloads", () =>
    Effect.gen(function* () {
      const { task, out } = yield* add(
        "only",
        { "subtitles.languages": ["en"] },
        { profile: "builtin.subtitles" },
      );
      const rec = yield* settled(task);
      expect(rec["resolved"]["kind"]).toMatchObject({ value: "subtitles", source: "built_in" });
      expect(tree(out)).toEqual(["Fixture only [only].en.srt"]);
    }),
  );
});

describe("the thumbnail, the description and NFO", () => {
  it.live("are delivered beside the media, each its own switch", () =>
    Effect.gen(function* () {
      const { task, out } = yield* add("paper", {
        "extras.thumbnail": true,
        "extras.description": true,
        "extras.nfo": true,
      });
      const rec = yield* settled(task);
      expect(rec["state"]["_tag"]).toBe("done");
      const [doc] = tree(out).filter((f) => !/-thumb|\.description|\.nfo/.test(f));
      const stem = path.basename(doc!, path.extname(doc!));
      expect(tree(out)).toEqual(
        [doc!, `${stem}-thumb.jpg`, `${stem}.description.txt`, `${stem}.nfo`].sort(),
      );
      // A JPEG thumbnail is copied as it is; the description's line breaks
      // are made plain; NFO is what a media server reads.
      expect(fs.readFileSync(path.join(out, `${stem}-thumb.jpg`))).toEqual(Buffer.from(jpeg.bytes));
      expect(fs.readFileSync(path.join(out, `${stem}.description.txt`), "utf8")).toBe(
        "A paper about shelves.\nWith notes.\n",
      );
      expect(fs.readFileSync(path.join(out, `${stem}.nfo`), "utf8")).toContain("<movie>");
      expect((rec["outputs"] as ReadonlyArray<Obj>).map((o) => [o["output"], o["state"]])).toEqual([
        ["media", "delivered"],
        ["thumbnail", "delivered"],
        ["description", "delivered"],
        ["metadata", "delivered"],
      ]);
      expect(requested("GET /item/paper/thumbnail/small")).toHaveLength(1);
    }),
  );
});

describe("a video's extras up to its pass", () => {
  it.live("lets the video through a subtitle cooldown, offering Embed now", () =>
    Effect.gen(function* () {
      site.rateLimitSubtitles(true);
      const { task } = yield* add("cool", {
        "embed.subtitles": true,
        "embed.cover": false,
        "subtitles.languages": ["en"],
      });
      const rec = yield* settled(task);
      site.rateLimitSubtitles(false);
      // The pass went without the subtitles, then met no FFmpeg here.
      expect(rec["state"]["failure"]["code"]).toBe("no_tool_for_platform");
      const n = noticeOf(rec, "subtitles_not_embedded");
      expect(n?.["actions"]).toEqual([
        expect.objectContaining({
          code: "rework",
          call: {
            _tag: "edit",
            batch: [
              expect.objectContaining({
                patch: { choices: { "embed.subtitles": true }, retry: true, rework: ["media"] },
              }),
            ],
          },
        }),
      ]);
      expect(requested("GET /item/cool/file")).not.toEqual([]);
    }),
  );

  it.live("gets SponsorBlock's segments in a step of its own, to mark or to cut", () =>
    Effect.gen(function* () {
      for (const mode of ["mark", "cut"] as const) {
        const id = mode === "mark" ? "marked" : "cut";
        const { task } = yield* add(id, {
          "sponsorBlock.mode": mode,
          "sponsorBlock.categories": ["sponsor", "intro"],
          "embed.cover": false,
        });
        const rec = yield* settled(task);
        expect(rec["resolved"]["sponsorBlock.mode"]).toMatchObject({ value: mode, layer: "add" });
        const seg = (rec["steps"] as ReadonlyArray<Obj>).find((s) => s["kind"] === "segments");
        expect(seg).toMatchObject({ state: "done", resource: "probe", outputs: ["media"] });
        expect(noticeOf(rec, "segments_missing")).toBeUndefined();
        expect(rec["state"]["failure"]["code"]).toBe("no_tool_for_platform");
        // By the start of the ID's hash, so the service never learns the ID.
        const prefix = createHash("sha256").update(id).digest("hex").slice(0, 5);
        const asked = requested(`GET /sponsorblock/skipSegments/${prefix}?`);
        expect(asked.map(decodeURIComponent)).toEqual([
          `GET /sponsorblock/skipSegments/${prefix}?categories=["sponsor","intro"]`,
        ]);
      }
    }),
  );

  it.live("goes on uncut when SponsorBlock has none yet, offering Cut again", () =>
    Effect.gen(function* () {
      site.sponsorBlock("none");
      const { task } = yield* add("none", { "sponsorBlock.mode": "cut", "embed.cover": false });
      const rec = yield* settled(task);
      site.sponsorBlock("answers");
      const n = noticeOf(rec, "segments_missing");
      expect(n).toMatchObject({ params: { why: "none_yet" } });
      expect(n?.["actions"]).toEqual([
        expect.objectContaining({
          code: "rework",
          call: {
            _tag: "edit",
            batch: [expect.objectContaining({ patch: { retry: true, rework: ["media"] } })],
          },
        }),
      ]);
      expect(rec["state"]["failure"]["code"]).toBe("no_tool_for_platform");
    }),
  );

  it.live("holds the pass while SponsorBlock is down, and an extra turned off goes", () =>
    Effect.gen(function* () {
      site.sponsorBlock("down");
      site.rateLimitSubtitles(true);
      const { task } = yield* add("down", {
        "sponsorBlock.mode": "cut",
        // Naming a language is enough to fetch its files.
        "subtitles.languages": ["en"],
        "embed.cover": false,
      });
      const held = yield* until(task, (r) => {
        const s = (r["steps"] ?? []) as ReadonlyArray<Obj>;
        const kind = (k: string, out?: string) =>
          s.find((x) => x["kind"] === k && (out === undefined || x["outputs"][0] === out));
        return (
          ["backoff", "failing"].includes(kind("segments")?.["hold"]?.["code"]) &&
          kind("fetch", "subtitles")?.["hold"]?.["code"] === "cooldown" &&
          kind("fetch", "media")?.["state"] === "done"
        );
      });
      // The pass waits for the segments; the subtitles wait on their own.
      expect((held["steps"] as ReadonlyArray<Obj>).find((s) => s["kind"] === "pass")).toMatchObject(
        { state: "planned" },
      );
      expect(held["resolved"]["extras.subtitles"]["editable"]).toMatchObject({
        code: "changes_now",
      });
      const off = yield* edit(task, { choices: { "extras.subtitles": false } });
      expect(off).toMatchObject({ outcome: "changed", changed: [["choices", "extras.subtitles"]] });
      const after = yield* get(task);
      expect(
        (after["steps"] as ReadonlyArray<Obj>).filter((s) => s["outputs"].includes("subtitles")),
      ).toEqual([]);
      // Turning SponsorBlock off lets the pass go.
      yield* edit(task, { choices: { "sponsorBlock.mode": "off" } });
      const rec = yield* settled(task);
      site.sponsorBlock("answers");
      site.rateLimitSubtitles(false);
      expect(rec["state"]["failure"]["code"]).toBe("no_tool_for_platform");
    }),
  );

  it.live(
    "asks the site for only a section, resolving a keyframe cut and the chapters it covers, and names the section",
    () =>
      Effect.gen(function* () {
        const { task } = yield* add("part", {
          "section.range": { from: 30_000, to: 90_000 },
          "embed.cover": false,
        });
        const rec = yield* settled(task);
        expect(rec["resolved"]["cut"]).toMatchObject({ value: "keyframes" });
        expect(rec["resolved"]["embed.chapters"]).toMatchObject({ value: true });
        expect(
          requested("GET /item/part/file").every((r) => r.includes("from=30000&to=90000")),
        ).toBe(true);
        const planned = (yield* call("plan", {
          of: { _tag: "edit", batch: [{ ref: task, patch: {} }] },
        }))["planned"][0];
        expect(planned["names"][0]["segments"].map((s: Obj) => s["text"]).join("")).toContain(
          "[0m30s-1m30s]",
        );
      }),
  );
});
