// The census's judgement: what a probe answered, and what makes a run red,
// as the census's design states them (ARCHITECTURE.md, Engines; the order's
// rules in orders.ts).

import { describe, expect, it } from "vitest";
import { Exit } from "effect";
import type { DownloaderError } from "@arroxy/engine/values";
import type { AloneProbe } from "../../src/sites.ts";
import { findingsOf, type Row, rowOf } from "./check.ts";

const measured = {
  requests: 3,
  rows: 0,
  quietest: 1000,
  ceiling: { requests: 40, silence: 120_000 },
};
const facts = {
  id: "x-01",
  site: "x",
  shape: "item" as const,
  engine: "gallery-dl",
  identity: "anonymous" as const,
  tools: "new" as const,
  version: "1",
  seconds: 2,
};
const failed = (e: DownloaderError): AloneProbe => ({ ...measured, outcome: Exit.fail(e) });
const erred = (code: string, c: unknown): DownloaderError =>
  ({ _tag: "engine_error", code, class: c }) as DownloaderError;

describe("a probe's answer", () => {
  it.each([
    [
      "the site's word for a wall",
      failed(erred("age_restricted", { _tag: "wall", reason: "age" })),
      "age",
    ],
    [
      "the downloader's why",
      failed(erred("login", { _tag: "downloader", why: "refused" })),
      "refused",
    ],
    ["gone", failed({ _tag: "gone" }), "gone"],
    ["a class with no why", failed(erred("drm", { _tag: "final" })), "final"],
    [
      "a tool that couldn't start",
      failed({ _tag: "spawn_error", tool: "yt-dlp", reason: "ENOENT" }),
      "no_tool",
    ],
  ])("is %s", (_, probe, answer) => {
    expect(rowOf(facts, probe).answer).toBe(answer);
  });

  it("is read, with the offer's parts by kind and its best picture, when it found a file", () => {
    const row = rowOf(facts, {
      ...measured,
      outcome: Exit.succeed({
        _tag: "probed",
        appliedAtSite: [],
        probed: {
          data: null,
          offer: {
            link: "https://x.com/a/status/1",
            catalog: {},
            outputs: [],
            parts: [
              { id: "image:1", kind: "image" },
              { id: "image:2", kind: "image" },
              { id: "picture", kind: "picture" },
            ],
            formats: [
              { id: "i1", carries: ["image:1"], height: 4096 },
              { id: "v1", carries: ["picture"], height: 720 },
              { id: "v2", carries: ["picture"], height: 1080 },
            ],
          },
        },
      }),
    });
    expect(row).toMatchObject({ answer: "read", files: { image: 2, picture: 1 }, height: 1080 });
  });

  it("is nothing when it listed no entry and found no file", () => {
    const row = rowOf(facts, {
      ...measured,
      outcome: Exit.succeed({
        _tag: "probed",
        appliedAtSite: [],
        probed: {
          data: null,
          offer: { link: "l", catalog: {}, outputs: [], parts: [], formats: [] },
        },
      }),
    });
    expect(row.answer).toBe("nothing");
  });
});

const row = (r: Partial<Row>): Row => ({
  ...facts,
  answer: "read",
  files: { image: 1 },
  rows: 0,
  requests: 3,
  quietest: 1000,
  ceiling: { requests: 40, silence: 120_000 },
  ...r,
});
const orders = {
  x: { item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl", "yt-dlp"] } },
  instagram: { list: { anonymous: ["gallery-dl", "yt-dlp"] } },
};
const texts = (rows: ReadonlyArray<Row>, before: ReadonlyArray<Row> = []) =>
  findingsOf(rows, orders, before).map((f) => f.text);

describe("a run is red", () => {
  it("for a downloader in an order that read none of its links where another read one", () => {
    expect(
      texts([
        row({ engine: "gallery-dl", answer: "refused", files: {} }),
        row({ engine: "yt-dlp" }),
      ]),
    ).toEqual([
      "x item anonymous: gallery-dl is in the order but read none of its 1 links",
      "x item anonymous: yt-dlp read a link but isn't in the order",
    ]);
  });

  it("where no downloader read a link signed out, for one that gave evidence outside the order or one in it that gave none", () => {
    const profile = { site: "instagram", shape: "list" as const, files: {} };
    expect(
      texts([
        row({ ...profile, engine: "gallery-dl", answer: "refused" }),
        row({ ...profile, engine: "yt-dlp", answer: "unreadable" }),
      ]),
      "both refused: each one's refusal is the evidence, as the order says",
    ).toEqual(["no probe read anything: the run measured nothing"]);
    expect(
      texts([
        row({ ...profile, engine: "gallery-dl", answer: "refused" }),
        row({ ...profile, engine: "yt-dlp", answer: "no_reader" }),
        row({ id: "x-02" }),
      ]),
    ).toEqual([
      "instagram list anonymous: no downloader read its 1 links, and yt-dlp, in the order, gave no evidence",
    ]);
    expect(
      texts([
        row({ ...profile, engine: "gallery-dl", answer: "refused" }),
        row({ ...profile, engine: "yt-dlp", answer: "crash" }),
        row({ id: "x-02" }),
      ]),
      "a crash is no evidence of a wall",
    ).toEqual([
      "instagram list anonymous: no downloader read its 1 links, and yt-dlp, in the order, gave no evidence",
      "x-01, yt-dlp, signed out: the probe crashed",
    ]);
    expect(
      texts([
        row({ ...profile, site: "x", shape: "item", engine: "yt-dlp", answer: "refused" }),
        row({ ...profile, site: "x", shape: "item", engine: "gallery-dl", answer: "refused" }),
        row({ id: "x-02", site: "y" }),
      ]),
    ).toEqual([
      "x item anonymous: no downloader read its 1 links, and yt-dlp gave evidence but isn't in the order",
    ]);
  });

  it("for no downloader outside an order that only found a link's item gone, as a removed link answers whoever reads it", () => {
    expect(
      texts([
        row({ answer: "refused", files: {} }),
        row({ engine: "yt-dlp", answer: "gone", files: {} }),
        row({ id: "bs-01", site: "bluesky" }),
      ]),
    ).toEqual([]);
  });

  it("for a group with an order that no downloader read signed in", () => {
    expect(
      texts([
        row({ identity: "signed_in", answer: "refused", files: {} }),
        row({ identity: "signed_in", engine: "yt-dlp", answer: "refused", files: {} }),
        row({ id: "x-02" }),
      ]),
    ).toEqual(["x item signed_in: no downloader read any of its 1 links"]);
  });

  it("for nothing but sites and identities without an order, compared only with the run before", () => {
    expect(
      texts([
        row({ site: "vimeo", engine: "gallery-dl", answer: "refused", files: {} }),
        row({ site: "vimeo", engine: "yt-dlp" }),
        row({ site: "instagram", shape: "list", identity: "signed_in", engine: "yt-dlp" }),
        row({ site: "instagram", shape: "list", identity: "signed_in", engine: "gallery-dl" }),
      ]),
    ).toEqual([]);
  });

  it("for a link that got less than in the run before: not read, fewer files of a kind, entries, a lower picture, or a hand-off no longer made", () => {
    const before = [
      row({ id: "a" }),
      row({ id: "b", files: { image: 4 } }),
      row({ id: "c", shape: "list", rows: 5 }),
      row({ id: "d", files: { picture: 1 }, height: 1080 }),
      row({ id: "e", answer: "refused", files: {} }),
      row({ id: "e#video", shape: "video", engine: "yt-dlp" }),
      row({ id: "f#video", shape: "video", engine: "yt-dlp" }),
    ];
    expect(
      texts(
        [
          row({ id: "a", answer: "refused", files: {} }),
          row({ id: "b", files: { image: 3 } }),
          row({ id: "c", shape: "list", rows: 2 }),
          row({ id: "d", files: { picture: 1 }, height: 720 }),
          row({ id: "e" }),
        ],
        before,
      ),
    ).toEqual([
      "e#video, yt-dlp, signed out: read in the run before, now not probed",
      "a, gallery-dl, signed out: read before, now refused in the run before",
      "b, gallery-dl, signed out: 4 image before, now 3 in the run before",
      "c, gallery-dl, signed out: 5 entries before, now 2 in the run before",
      "d, gallery-dl, signed out: 1080p before, now 720 in the run before",
    ]);
  });

  it("for a link the new tools read worse than the old ones on the same day, or no longer hand off", () => {
    expect(
      texts([
        row({ tools: "old", version: "2026.10.26", files: { image: 4 } }),
        row({ version: "2026.11.23", files: { image: 1 } }),
        row({ id: "x-01#video", tools: "old", version: "2026.10.26" }),
      ]),
    ).toEqual([
      "x-01#video, gallery-dl, signed out: read with gallery-dl 2026.10.26, not probed with the new tools",
      "x-01, gallery-dl, signed out: 4 image before, now 1 with gallery-dl 2026.10.26, against 2026.11.23",
    ]);
  });

  it("for a probe that crashed, whose tool didn't start, or that the site asked to slow down", () => {
    expect(
      texts([
        row({}),
        row({ id: "x-02", answer: "crash", files: {} }),
        row({ id: "x-03", answer: "no_tool", code: "ENOENT", files: {} }),
        row({ id: "x-04", answer: "cooldown", code: "rate_limited", files: {} }),
      ]),
    ).toEqual([
      "x-02, gallery-dl, signed out: the probe crashed",
      "x-03, gallery-dl, signed out: its tool didn't start (ENOENT)",
      "x-04, gallery-dl, signed out: the site asked to slow down (rate_limited)",
    ]);
  });

  it("for a probe stopped at a ceiling or the census's limit, or past half a ceiling", () => {
    expect(
      texts([
        row({ requests: 21 }),
        row({ id: "x-02", quietest: 61_000 }),
        row({ id: "x-03", answer: "too_many", files: {} }),
        row({ id: "x-04", requests: 20, quietest: 60_000 }),
        row({ id: "x-05", answer: "too_long", files: {} }),
      ]),
    ).toEqual([
      "x-01, gallery-dl, signed out: 21 requests, past half its ceiling of 40",
      "x-02, gallery-dl, signed out: silent 61 s, past half its ceiling of 120 s",
      "x-03, gallery-dl, signed out: stopped at a ceiling, too_many",
      "x-05, gallery-dl, signed out: ran past the census's limit on one probe",
    ]);
  });

  it("when no probe read anything", () => {
    expect(texts([])).toEqual(["no probe read anything: the run measured nothing"]);
    expect(texts([row({ answer: "unreadable", files: {} })])).toContain(
      "no probe read anything: the run measured nothing",
    );
  });
});
