import { nothingOff } from "@arroxy/contract/areas";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { LoginUnsupported } from "@arroxy/os/installKind";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import type { Format, Offer, Part } from "@arroxy/engine/values";
import { openDatabase } from "../src/db.ts";
import { dataFolderFiles, type Files, makeFiles } from "../src/files.ts";
import { makeConsent, WORDS } from "../src/consent.ts";
import { type ImportTicked, makeHost, PREDECESSOR } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import {
  ANSWER_WRITE_LIMIT,
  apply,
  exploreWasOff,
  findOldArroxy,
  IMPORT_LIMIT,
  oldArroxyQuestion,
  type Read,
  translate,
  type Translated,
} from "../src/old-arroxy.ts";
import { fit, type Segment } from "../src/names.ts";
import { type Homes, type OriginList, resolve } from "../src/planner.ts";
import { makeRoutes } from "../src/routes.ts";
import { hotkeyOsOf, makeSettings, type OwnToolCheck, type Route } from "../src/settings.ts";
import { openFresh } from "./fresh.ts";

// The hand-written fixtures (old-arroxy/README.md): old Arroxy's
// settings.json as a user left it, at several releases.
const fixture = (name: string) =>
  fs.readFileSync(new URL(`./old-arroxy/${name}`, import.meta.url), "utf8");
const edited = (name: string, edit: (file: any) => void) => {
  const file = JSON.parse(fixture(name));
  edit(file);
  return JSON.stringify(file);
};

const mac = {
  platform: "darwin",
  oldFolder: "/Users/ann/Library/Application Support/arroxy",
  homes: {
    downloads: "/Users/ann/Downloads",
    music: "/Users/ann/Music",
    videos: "/Users/ann/Movies",
    pictures: "/Users/ann/Pictures",
    documents: "/Users/ann/Documents",
    desktop: "/Users/ann/Desktop",
  } satisfies Homes,
};
const linux = {
  platform: "linux",
  oldFolder: "/home/ann/.config/arroxy",
  homes: {
    downloads: "/home/ann/Downloads",
    music: "/home/ann/Music",
    videos: "/home/ann/Videos",
    pictures: "/home/ann/Pictures",
    documents: "/home/ann/Documents",
    desktop: "/home/ann/Desktop",
  } satisfies Homes,
};
const windows = {
  platform: "win32",
  oldFolder: "C:\\Users\\Ann\\AppData\\Roaming\\arroxy",
  homes: {
    downloads: "C:\\Users\\Ann\\Downloads",
    music: "C:\\Users\\Ann\\Music",
    videos: "C:\\Users\\Ann\\Videos",
    pictures: "C:\\Users\\Ann\\Pictures",
    documents: "C:\\Users\\Ann\\Documents",
    desktop: "C:\\Users\\Ann\\Desktop",
  } satisfies Homes,
};
type Machine = typeof mac | typeof linux | typeof windows;

// Old Arroxy's file imported into a fresh core's Settings, on a real
// database in a temp data folder, as this computer's device.  `plan` is
// what a link would get now: the core's planner over the layers the
// device's active profile (or the one named) reads.  The core runs on the
// machine whose file it imports, so Settings checks a shortcut by its OS.
// Settings' check of a tool's own file, passing any: the fixtures' paths
// are other machines'.
const anyTool: OwnToolCheck = () => Effect.succeed(undefined);
const imported = (
  read: string | Read,
  machine: Machine = mac,
  ownToolCheck: OwnToolCheck = anyTool,
  statFile?: Files["stat"],
  ticked: (t: Translated) => Translated = (t) => t,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-import-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const settings = makeSettings(db.sql, yield* makeHub, {
      ownToolCheck,
      os: hotkeyOsOf(machine.platform),
      ...(statFile === undefined ? {} : { statFile }),
    });
    const translated = ticked(
      translate({
        read: typeof read === "string" ? { _tag: "text", text: read } : read,
        homes: machine.homes,
        oldFolder: machine.oldFolder,
        platform: machine.platform,
      }),
    );
    const { report, browser } = yield* apply(settings, translated, 1_000_000);
    const device = yield* settings.thisDevice;
    const active = yield* settings.activeProfile(device);
    const plan = (
      offer: Offer,
      more: { profile?: string; siteType?: string; origin?: ReadonlyArray<OriginList> } = {},
    ) =>
      Effect.map(
        Effect.flatMap(settings.currentPin, (pin) => settings.layers(more.profile ?? active, pin)),
        (layers) =>
          resolve(layers, offer, {
            homes: machine.homes,
            home: machine.homes.downloads,
            off: nothingOff,
            item: { site: "fixture", id: "abc123" },
            sponsorBlock: true,
            ...(more.siteType === undefined ? {} : { siteType: more.siteType }),
            ...(more.origin === undefined ? {} : { origin: more.origin }),
          }),
      );
    const value = (key: Parameters<typeof settings.settingRecord>[0]) =>
      Effect.map(settings.settingRecord(key), (r) => r.spec.value);
    return { settings, translated, report, browser, device, active, plan, value };
  });

// A video as a site serves it: SDR and HDR pictures, VP9 and H.264, a 720p
// only in HDR, stereo and 5.1 sound, and English and German subtitles, the
// German ones automatic.
const picture: Part = { id: "picture", kind: "picture" };
const sound: Part = { id: "sound", kind: "sound", original: true };
const f = (id: string, carries: ReadonlyArray<string>, rest: Partial<Format>): Format => ({
  id,
  carries,
  ...rest,
});
const video: Offer = {
  link: "https://fixture.test/v/abc123",
  catalog: { title: "Intro to sets", uploader: "Ann", date: "2026-03-04" },
  parts: [
    picture,
    sound,
    { id: "sub:en", kind: "subtitle", language: "en", automatic: false },
    { id: "sub:de", kind: "subtitle", language: "de", automatic: true },
  ],
  // Hand-written in the site's order, its best last, modeled on yt-dlp's
  // listing of YouTube: worst first, and at one height H.264 before VP9.
  formats: [
    f("eac3", ["sound"], { audioCodec: "eac3", audioBitrate: 96_000, channels: 6 }),
    f("aac", ["sound"], { audioCodec: "aac", audioBitrate: 128_000, channels: 2 }),
    f("opus", ["sound"], { audioCodec: "opus", audioBitrate: 160_000, channels: 2 }),
    f("360-h264", ["picture"], { height: 360, videoCodec: "h264", container: "mp4" }),
    f("480-h264", ["picture"], { height: 480, videoCodec: "h264", container: "mp4" }),
    f("720-vp9-hdr", ["picture"], { height: 720, videoCodec: "vp9", hdr: true }),
    f("1080-h264", ["picture"], { height: 1080, videoCodec: "h264", container: "mp4" }),
    f("1080-vp9", ["picture"], { height: 1080, videoCodec: "vp9", container: "webm" }),
    f("1080-vp9-hdr", ["picture"], { height: 1080, videoCodec: "vp9", hdr: true }),
    f("2160-vp9", ["picture"], { height: 2160, videoCodec: "vp9", container: "webm" }),
    f("en.vtt", ["sub:en"], { container: "vtt" }),
    f("de.vtt", ["sub:de"], { container: "vtt" }),
  ],
  outputs: ["media"],
};
// The picture and sound formats a plan picks.
const picked = (p: { readonly picks?: ReadonlyArray<{ readonly format: string }> }) =>
  (p.picks ?? []).map((x) => x.format).sort();
// The path under the download folder, as Library fits a name.
const fileOf = (p: { readonly name: ReadonlyArray<Segment> }) => {
  const at = fit(p.name, { folder: "/", platform: "linux" });
  return at._tag === "fits" ? [...at.dirs, at.stem].join("/") : at._tag;
};
const named = (p: { readonly name: ReadonlyArray<{ readonly text: string }> }) =>
  p.name.map((s) => s.text).join("");

// An episode as a site serves it: sound only.
const episode: Offer = {
  link: "https://fixture.test/a/ep12",
  catalog: { title: "Episode 12", uploader: "Ann" },
  parts: [sound],
  formats: [f("opus", ["sound"], { audioCodec: "opus", audioBitrate: 160_000, channels: 2 })],
  outputs: ["media"],
};
// Old Arroxy's 0.3.x shape: `common` without profiles.
const shape030 = (common: object) =>
  JSON.stringify({
    common: { defaultOutputDir: "/Users/ann/Downloads", analyticsEnabled: true, ...common },
    single: {},
    playlist: {},
  });

it.effect(
  "a 0.7.4 user's active profile downloads as they made it: 1080p SDR VP9 in MKV, subtitles embedded, sponsors cut, named by its template, into their folder",
  () =>
    Effect.gen(function* () {
      // HDR left at Auto in Settings, so only the profile's own SDR acts.
      const text = edited("settings-0.7.4-changed.json", (f) => {
        f.common.hdrPreference = "auto";
      });
      const { plan, active, settings } = yield* imported(text);
      expect((yield* settings.profileRecord(active!))?.message).toBe("Lectures");
      const p = yield* plan(video);
      expect(picked(p)).toEqual(["1080-vp9", "opus"]);
      expect(p.container.video).toBe("mkv");
      expect(p.folder.value).toBe("/Users/ann/Movies/Arroxy");
      // English and German, uploaded and automatic both, embedded only.
      expect(p.subtitles).toMatchObject({ files: false, embed: true });
      expect(p.subtitles?.tracks.length).toBe(2);
      expect(p.choices["sponsorBlock.mode"]?.value).toBe("cut");
      // The list's title is General's list folder already; its place,
      // three digits as old Arroxy padded it.
      expect(p.choices["names.item"]?.value).toBe("{place:03} - {title} [{id}]");
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["into a subtitles folder", "subfolder", "folder"],
  ["beside the video", "sidecar", "beside"],
] as const)("subtitles old Arroxy saved as files go %s", ([, mode, place]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      f.profiles.custom[0].subtitles.mode = mode;
    });
    const p = yield* (yield* imported(text)).plan(video);
    expect(p.subtitles).toMatchObject({ files: true, embed: false, place });
  }),
);

it.effect("a custom audio profile downloads its sound as MP3 at 320 kbit/s", () =>
  Effect.gen(function* () {
    const { plan } = yield* imported(fixture("settings-0.7.4-changed.json"));
    const p = yield* plan(episode, { profile: "podcasts-mp3" });
    expect(p.kind.value).toBe("audio");
    expect(p.container.audio).toBe("mp3");
    expect(p.audioBitrate.value).toBe("320");
  }),
);

it.effect("a custom Smart TV profile saved as MKV downloads H.264 with AAC into MKV", () =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      Object.assign(f.profiles.custom[1].media, { goal: "smart-tv", fileType: "mkv" });
    });
    const p = yield* (yield* imported(text)).plan(video, { profile: "clips" });
    expect(p.container.video).toBe("mkv");
    // SDR, as the imported HDR avoided, in H.264, which needs no conversion.
    expect(picked(p)).toEqual(["aac", "480-h264"].sort());
    expect(p.convert?.to).toBe("h264");
  }),
);

it.effect(
  "a General video takes the folder and file name template set in Settings, a channel's video the same folder with Channels' own names",
  () =>
    Effect.gen(function* () {
      const { plan } = yield* imported(fixture("settings-0.7.4-changed.json"));
      const general = yield* plan(video, { profile: "builtin.720p" });
      expect(general.folder.value).toBe("/Users/ann/Movies/Arroxy");
      expect(named(general)).toBe("Ann/Intro to sets [abc123]");
      const channel = yield* plan(video, { profile: "builtin.720p", siteType: "channels" });
      expect(channel.libraryType.value).toBe("channels");
      expect(channel.folder.value).toBe("/Users/ann/Movies/Arroxy");
      expect(channel.choices["names.item"]?.source).toBe("automatic");
      expect(named(channel)).toBe("Ann/2026-03-04 Intro to sets [abc123]");
    }),
);

it.effect(
  "SDR picked in Settings holds, even at a lower height, for a custom and a built-in profile that don't say otherwise, the custom one's file type left to Arroxy",
  () =>
    Effect.gen(function* () {
      const changed = yield* imported(fixture("settings-0.7.4-changed.json"));
      // "Clips": 720p, and nothing said about HDR or the file type.
      const clips = yield* changed.plan(video, { profile: "clips" });
      expect(picked(clips)).toEqual(["480-h264", "opus"]);
      expect(clips.choices["quality.hdr"]?.layer).toBe("defaults");
      expect(clips.container.video).toBe("auto");
      expect(picked(yield* changed.plan(video, { profile: "builtin.720p" }))).toEqual([
        "480-h264",
        "opus",
      ]);
    }),
);

it.effect(
  "a renamed built-in keeps its name and changes: surround sound, sponsors marked; one saved unchanged stays as shipped",
  () =>
    Effect.gen(function* () {
      const { plan, settings } = yield* imported(fixture("settings-0.7.4-changed.json"));
      const rec = yield* settings.profileRecord("builtin.1080p");
      expect(rec?.message).toBe("Full HD (TV)");
      expect(rec?.modified).toBe(true);
      const p = yield* plan(video, { profile: "builtin.1080p" });
      expect(picked(p)).toEqual(["1080-vp9", "eac3"]);
      expect(p.choices["sponsorBlock.mode"]?.value).toBe("mark");
      // Opened and saved with no change, Small file is as shipped.
      expect((yield* settings.profileRecord("builtin.480p"))?.modified).toBe(false);
    }),
);

it.effect("Audio only turned into a video profile downloads the video", () =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      f.profiles.overrides.push({
        ...f.profiles.overrides[1],
        id: "audio-only",
        icon: "audio",
        media: {
          kind: "video-audio",
          goal: "best-picture",
          tier: "720",
          fileType: "auto",
          audio: { native: { kind: "default" } },
        },
      });
    });
    const p = yield* (yield* imported(text)).plan(video, { profile: "builtin.audio" });
    expect(p.kind.value).not.toBe("audio");
    expect(picked(p)).toEqual(["480-h264", "opus"]);
  }),
);

it.effect(
  "a built-in's shipped English name counts as unchanged only in a file from before 0.7.3",
  () =>
    Effect.gen(function* () {
      // 0.5.x stored "Small file" on every changed copy of it.
      const older = yield* imported(fixture("settings-0.5.x.json"), linux);
      expect((yield* older.settings.profileRecord("builtin.480p"))?.spec["name"]).toBeUndefined();
      // From 0.7.3 on, a name on a built-in is one the user typed.
      const typed = edited("settings-0.7.4-changed.json", (f) => {
        f.profiles.overrides[0].name = "Full HD 1080p";
      });
      const newer = yield* imported(typed);
      expect((yield* newer.settings.profileRecord("builtin.1080p"))?.spec["name"]).toBe(
        "Full HD 1080p",
      );
    }),
);

it.effect(
  "what the user never changed stays unset, so Arroxy's own values act, but for the Aurora they had",
  () =>
    Effect.gen(function* () {
      const { settings, value, plan, device, report } = yield* imported(
        fixture("settings-0.7.4-untouched.json"),
      );
      for (const key of ["route", "gentle", "speed_limit", "slots.network"] as const)
        expect(yield* value(key)).toBeUndefined();
      expect(report.left).not.toContainEqual({ code: "own_pace" });
      expect((yield* settings.defaultsRecord()).spec).toEqual({});
      expect((yield* settings.defaultsRecord("general")).spec).toEqual({});
      expect((yield* settings.deviceRecord(device, device))?.spec).toEqual({
        name: expect.any(String),
        activeProfile: "builtin.720p",
        // Old Arroxy shipped with it, where a new person here starts on Arroxy's own theme.
        lightTheme: "aurora",
        darkTheme: "aurora",
      });
      const p = yield* plan(video);
      expect(p.folder.value).toBe("/Users/ann/Downloads");
      expect(p.folder.source).toBe("automatic");
      expect(named(p)).toBe("Intro to sets [abc123]");
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["on macOS, in another case, is unchanged", mac, "/users/ann/downloads", undefined],
  [
    "on Linux, in another case, is another folder",
    linux,
    "/home/ann/downloads",
    "/home/ann/downloads",
  ],
] as const)("the Downloads folder %s", ([, machine, folder, global]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      f.common.defaultOutputDir = folder;
    });
    const { settings } = yield* imported(text, machine);
    expect((yield* settings.defaultsRecord()).spec.choices?.["folder"]).toBe(global);
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["off there stays off", { writeM3u: false }, false],
  ["on there stays Arroxy's own choice, which is on", { writeM3u: true }, undefined],
  ["never touched there stays Arroxy's own choice, which is on", {}, undefined],
] as const)("the .m3u beside a playlist's files: %s", ([, common, set]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      Object.assign(f.common, common);
    });
    const { settings, plan } = yield* imported(text);
    expect((yield* settings.defaultsRecord("general")).spec.choices?.["extras.playlist"]).toBe(set);
    const entry = yield* plan(video, {
      origin: [
        {
          list: { site: "fixture", id: "PL" },
          kind: "playlist",
          newestFirst: false,
          title: "Sets",
          numbers: { place: 1 },
        },
      ],
    });
    expect(entry.playlist !== undefined).toBe(set !== false);
  }),
);

// A place is stored by name, so the folder means the same on another computer.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a place itself, as that place", linux, "/home/ann/Music", "music"],
  [
    "a folder under a place, as the place and the folders",
    mac,
    "/Users/ann/Movies/My Clips",
    "videos/My Clips",
  ],
  [
    "a folder under a place, in another case, keeping its own",
    windows,
    "c:\\users\\ann\\videos\\Clips",
    "videos/Clips",
  ],
  ["a folder in no place, as its path", linux, "/srv/media", "/srv/media"],
  [
    "a folder in a place set inside another, as the closest place",
    { ...linux, homes: { ...linux.homes, music: "/home/ann/Downloads/Music" } },
    "/home/ann/Downloads/Music/Live",
    "music/Live",
  ],
  // Lowercased, İ is two characters long, as i with a combining dot is.
  [
    "under a home whose name lowercases longer, keeping the folders whole",
    { ...mac, homes: { ...mac.homes, music: "/Users/İLKİN/Music" } },
    "/Users/İLKİN/Music/Live",
    "music/Live",
  ],
  [
    "under a home spelled in another case of another length, keeping the folders whole",
    { ...mac, homes: { ...mac.homes, music: "/Users/İLKİN/Music" } },
    "/Users/i̇lki̇n/Music/Live",
    "music/Live",
  ],
  [
    "a folder under a place whose name a place can't store, as its path",
    linux,
    "/home/ann/Music/a\\b",
    "/home/ann/Music/a\\b",
  ],
  [
    "a folder whose name Windows can't hold (a colon), as its path",
    linux,
    "/home/ann/Music/a:b",
    "/home/ann/Music/a:b",
  ],
] as const)("old Arroxy's folder imports %s", ([, machine, folder, imported_]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      f.common.defaultOutputDir = folder;
    });
    const { settings } = yield* imported(text, machine);
    expect((yield* settings.defaultsRecord()).spec.choices?.["folder"]).toBe(imported_);
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["inside a place, as that place", "/Users/ann/Music/Talks", "music/Talks"],
  ["in no place, as its path", "/srv/talks", "/srv/talks"],
] as const)("a profile's own folder %s, its files still found there", ([, dir, imported_]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      f.profiles.custom[0].output = { kind: "fixed", dir };
    });
    const { settings, translated } = yield* imported(text);
    expect((yield* settings.profileRecord("lectures"))?.spec.choices?.["folder"]).toBe(imported_);
    expect(translated.folders).toContain(dir);
  }),
);

it.effect(
  "a built-in the user hid is removed and can be restored, one they showed is restored, one shown whose saved copy says hidden stays shown",
  () =>
    Effect.gen(function* () {
      const text = edited("settings-0.7.4-changed.json", (f) => {
        f.profiles.overrides[0].enabled = false;
      });
      const { settings } = yield* imported(text);
      const tv = yield* settings.profileRecord("builtin.tv_480p");
      expect(tv?.state).toBe("removed");
      const restore = tv?.actions.find((a) => a.code === "restore_profile") as
        | { call: { batch: ReadonlyArray<never> } }
        | undefined;
      const who = { device: yield* settings.thisDevice, client: "renderer" };
      yield* settings.write(restore!.call.batch, { dryRun: false, who, at: 2_000_000 });
      expect((yield* settings.profileRecord("builtin.tv_480p"))?.state).toBe("active");
      expect((yield* settings.profileRecord("builtin.240p"))?.state).toBe("active");
      expect((yield* settings.profileRecord("builtin.144p"))?.state).toBe("removed");
      expect((yield* settings.profileRecord("builtin.1080p"))?.state).toBe("active");
    }),
);

it.effect(
  "profiles keep the order the user dragged them into, a built-in shipped since joining at its end",
  () =>
    Effect.gen(function* () {
      const { settings } = yield* imported(fixture("settings-0.7.4-changed.json"));
      expect(yield* settings.profileKeys()).toEqual([
        "lectures",
        "builtin.best",
        "builtin.2160p",
        "builtin.1440p",
        "builtin.1080p",
        "builtin.720p",
        "builtin.480p",
        "builtin.tv_1080p",
        "builtin.tv_720p",
        "builtin.audio",
        "builtin.subtitles",
        "builtin.240p",
        "clips",
        "podcasts-mp3",
        // Shipped after the order the user dragged, they join at its end.
        "builtin.av1",
        "builtin.share",
        "builtin.transcript",
        "builtin.everything",
        "builtin.images",
        "builtin.documents",
      ]);
    }),
);

it.effect("a profile named without Latin letters is known by its old id", () =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      f.profiles.custom[1].name = "Кліпи";
    });
    const { settings } = yield* imported(text);
    expect((yield* settings.profileRecord("a1d07b55-2c3e-4f19-8e6a-0b9c4d7e2f13"))?.message).toBe(
      "Кліпи",
    );
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["Full HD 1080p", fixture("settings-0.7.4-windows.json"), windows, "builtin.1080p"],
  ["a 0.5.x custom profile", fixture("settings-0.5.x.json"), linux, "living-room-tv"],
  [
    "none yet, in a file from before profiles",
    fixture("settings-0.2.x.json"),
    linux,
    "builtin.720p",
  ],
  [
    "a hidden built-in never shown, so Balanced",
    edited("settings-0.7.4-untouched.json", (f) => {
      f.profiles.active.id = "low-144";
    }),
    mac,
    "builtin.720p",
  ],
  [
    "a custom profile it no longer had, so Balanced",
    edited("settings-0.7.4-changed.json", (f) => {
      f.profiles.active.id = "0f0f0f0f-0000-4000-8000-000000000000";
    }),
    mac,
    "builtin.720p",
  ],
] as const)(
  "the active profile is the one old Arroxy downloaded with: %s",
  ([, text, machine, key]) =>
    Effect.gen(function* () {
      expect((yield* imported(text, machine)).active).toBe(key);
    }),
);

it.effect(
  "a hidden custom profile is removed; hidden while active, it gives way to Balanced, or with Balanced hidden too to the first shown, as old Arroxy downloaded",
  () =>
    Effect.gen(function* () {
      const hidden = edited("settings-0.7.4-changed.json", (f) => {
        f.profiles.custom[0].enabled = false;
      });
      const one = yield* imported(hidden);
      expect(one.active).toBe("builtin.720p");
      expect((yield* one.settings.profileRecord("lectures"))?.state).toBe("removed");
      const both = edited("settings-0.7.4-changed.json", (f) => {
        f.profiles.custom[0].enabled = false;
        f.profiles.enabledOverrides.balanced = false;
      });
      // The order puts Lectures first, then Best available.
      const second = yield* imported(both);
      expect(second.active).toBe("builtin.best");
    }),
);

it.effect(
  "an import that hid 1080p video, the profile a new device starts on, leaves the device on its profile with no notice that it moved",
  () =>
    Effect.gen(function* () {
      const text = edited("settings-0.7.4-changed.json", (f) => {
        f.profiles.enabledOverrides["hd-1080"] = false;
      });
      const one = yield* imported(text);
      expect(one.active).toBe("lectures");
      expect((yield* one.settings.profileRecord("builtin.1080p"))?.state).toBe("removed");
      // The one notice is the offer of the lines that pick a profile by the link.
      const device = yield* one.settings.deviceRecord(one.device, one.device);
      expect(device?.notices.map((n) => n.id)).toEqual(["link_profiles"]);
    }),
);

it.effect(
  "a person from old Arroxy who leaves their old profile behind still gets one profile for every link, and the offer of the others",
  () =>
    Effect.gen(function* () {
      const { settings, device } = yield* imported(
        fixture("settings-0.7.4-changed.json"),
        mac,
        anyTool,
        undefined,
        (t) => ({ ...t, active: [] }),
      );
      expect(Object.keys(yield* settings.linkLines(device)).toSorted()).toEqual(["sites", "yours"]);
      const notices = (yield* settings.deviceRecord(device, device))?.notices;
      expect(notices?.map((n) => n.id)).toEqual(["link_profiles"]);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["file", { cookiesMode: "file" }, "/Users/ann/Documents/cookies.txt", undefined],
  ["browser", { cookiesMode: "browser" }, undefined, { name: "firefox" }],
  ["off", { cookiesMode: "off" }, undefined, undefined],
  ["Explore", { cookiesMode: "explore" }, undefined, undefined],
] as const)(
  "the sign-in source is the one old Arroxy used, the other one ignored: %s",
  ([, common, file, browser]) =>
    Effect.gen(function* () {
      const text = edited("settings-0.7.4-changed.json", (f) => {
        Object.assign(f.common, common);
      });
      const imports = yield* imported(text);
      const { value, report } = imports;
      expect(yield* value("cookies_file")).toEqual(file);
      expect(yield* value("browser")).toEqual(browser);
      expect(report.came.signInSource).toBe(file !== undefined || browser !== undefined);
      // New Arroxy reads a browser only for the sites the user picks, so the
      // upgrade offers to choose them.
      expect(report.left.some((l) => l.code === "browser_sites")).toBe(browser !== undefined);
      expect(imports.browser).toBe(browser?.name);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "on with a file",
    { cookiesEnabled: true, cookiesPath: "/Users/ann/cookies.txt" },
    "/Users/ann/cookies.txt",
  ],
  ["on with no file", { cookiesEnabled: true, cookiesPath: "" }, undefined],
  ["off", { cookiesEnabled: false, cookiesPath: "/Users/ann/cookies.txt" }, undefined],
] as const)(
  "a 0.3.0 file's cookies.txt comes over only where it was turned on: %s",
  ([, common, file]) =>
    Effect.gen(function* () {
      const { value, report } = yield* imported(shape030(common));
      expect(yield* value("cookies_file")).toEqual(file);
      expect(report.came.signInSource).toBe(file !== undefined);
    }),
);

// Settings refuses a cookies file where none is (no_file_at): old Arroxy's
// may have been moved or deleted since, or something else put there.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["no longer there", path.join(os.tmpdir(), "arroxy-no-such-dir", "cookies.txt"), "missing"],
  ["a folder now", os.tmpdir(), "not_a_file"],
] as const)(
  "a cookies.txt file old Arroxy named that is %s is left behind, named with its path and why, and signs nothing in",
  ([, gone, reason]) =>
    Effect.gen(function* () {
      const { value, report } = yield* imported(
        shape030({ cookiesEnabled: true, cookiesPath: gone }),
        mac,
        anyTool,
        makeFiles().stat,
      );
      expect(yield* value("cookies_file")).toBeUndefined();
      expect(report.left).toContainEqual({
        code: "refused",
        setting: "cookies_file",
        path: gone,
        reason,
      });
      expect(report.came.signInSource).toBe(false);
    }),
);

it.effect("a path inside old Arroxy's folder is left behind and named, never set", () =>
  Effect.gen(function* () {
    const { value, report } = yield* imported(fixture("settings-0.7.4-windows.json"), windows);
    expect(yield* value("cookies_file")).toBeUndefined();
    expect(report.left).toContainEqual({
      code: "inside_old_folder",
      setting: "cookies_file",
      path: "C:\\Users\\Ann\\AppData\\Roaming\\Arroxy\\cookies.txt",
    });
    expect(report.came.signInSource).toBe(false);
  }),
);

it.effect("Windows paths compare without case or a trailing separator", () =>
  Effect.gen(function* () {
    const { plan, settings } = yield* imported(fixture("settings-0.7.4-windows.json"), windows);
    expect((yield* settings.defaultsRecord()).spec).toEqual({});
    expect((yield* plan(video)).folder.value).toBe("C:\\Users\\Ann\\Downloads");
  }),
);

it.effect(
  "on Windows a profile's own folder and the user's own yt-dlp come over, and a Ctrl+Alt hotkey, which types as AltGr there, is left behind",
  () =>
    Effect.gen(function* () {
      const { plan, value, settings, device, report } = yield* imported(
        fixture("settings-0.7.4-windows.json"),
        windows,
      );
      expect((yield* plan(video, { profile: "archive" })).folder.value).toBe("E:\\Media\\Archive");
      expect(yield* value("tools.yt-dlp")).toBe("D:\\Tools\\yt-dlp.exe");
      expect((yield* settings.deviceRecord(device, device))?.spec).not.toHaveProperty("hotkey");
      expect(report.left).toContainEqual({ code: "hotkey_unfit" });
    }),
);

it.effect(
  "a 0.5.x Smart TV profile downloads H.264 with AAC at its first height, its file type left to Arroxy; a changed built-in's height holds; HDR is preferred, as old Arroxy then ran it; a Super hotkey is left behind",
  () =>
    Effect.gen(function* () {
      const { plan, report } = yield* imported(fixture("settings-0.5.x.json"), linux);
      const tv = yield* plan(video);
      expect(picked(tv)).toEqual(["1080-h264", "aac"]);
      // Smart TV is H.264 with Convert on.
      expect(tv.choices["convert.missing"]?.value).toBe(true);
      expect(tv.container.video).toBe("auto");
      expect(tv.choices["quality.hdr"]).toMatchObject({ value: "prefer", layer: "defaults" });
      // Small file, its height changed to 360p.
      expect(picked(yield* plan(video, { profile: "builtin.480p" }))).toEqual(["360-h264", "opus"]);
      expect(report.left).toContainEqual({ code: "hotkey_unfit" });
    }),
);

// Files old Arroxy wrote itself, from choices made in its window
// (old-arroxy/window/README.md), on a Mac whose user is `admin`.
const windowFile = (name: string) => fixture(`window/${name}`);
const vm = {
  platform: "darwin",
  oldFolder: "/Users/admin/Library/Application Support/arroxy",
  homes: {
    downloads: "/Users/admin/Downloads",
    music: "/Users/admin/Music",
    videos: "/Users/admin/Movies",
    pictures: "/Users/admin/Pictures",
    documents: "/Users/admin/Documents",
    desktop: "/Users/admin/Desktop",
  } satisfies Homes,
};

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["as 0.4.27 left it", "0.4.27.json"],
  ["after 0.6.2 opened it", "0.4.27-then-0.6.2.json"],
] as const)(
  "what a user set in 0.4.27's window comes over as set there, %s: the folder, file names, proxy, speed limit, Firefox's sign-ins, surround sound, light theme, the ⌥⌘K shortcut and usage reports off; Lectures active and as made, HDR preferred; TV 720 and Podcasts; Small file at 360p under its shipped name; Smart TV SD hidden",
  ([, name]) =>
    Effect.gen(function* () {
      const { plan, value, settings, device, active, browser, translated } = yield* imported(
        windowFile(name),
        vm,
      );
      expect(yield* value("route")).toEqual({ _tag: "proxy", url: "http://127.0.0.1:8080" });
      expect(yield* value("speed_limit")).toBe(500 * 1024);
      expect(browser).toBe("firefox");
      expect((yield* settings.deviceRecord(device, device))?.spec).toMatchObject({
        theme: "light",
        hotkey: { key: "K", modifiers: ["alt", "primary"] },
      });
      expect(translated.usageReports).toBe(false);
      const general = yield* plan(video, { profile: "builtin.720p" });
      expect(general.folder.value).toBe("/Users/admin/Movies/Arroxy");
      expect(named(general)).toBe("2026-03-04 - Intro to sets");

      // Lectures: Best native up to 1080p, HDR as old Arroxy then ran it,
      // English and German subtitles embedded, sponsors cut.
      expect((yield* settings.profileRecord(active!))?.message).toBe("Lectures");
      const lectures = yield* plan(video);
      expect(picked(lectures)).toEqual(["1080-vp9-hdr", "eac3"]);
      expect(lectures.subtitles).toMatchObject({ files: false, embed: true });
      expect(lectures.choices["sponsorBlock.mode"]?.value).toBe("cut");
      expect(lectures.choices["names.item"]?.value).toBe("{place:03} - {title}");
      // TV 720: Smart TV H.264 MP4, up to 720p, the 720p HDR converted.
      const tv720 = yield* plan(video, { profile: "tv-720" });
      expect(picked(tv720)).toEqual(["720-vp9-hdr", "aac"].sort());
      expect(tv720.convert?.to).toBe("h264");
      const podcasts = yield* plan(episode, { profile: "podcasts" });
      expect([podcasts.kind.value, podcasts.container.audio, podcasts.audioBitrate.value]).toEqual([
        "audio",
        "mp3",
        "192",
      ]);
      expect(picked(yield* plan(video, { profile: "builtin.480p" }))).toEqual(["360-h264", "eac3"]);
      expect((yield* settings.profileRecord("builtin.480p"))?.spec).not.toHaveProperty("name");
      expect((yield* settings.profileRecord("builtin.tv_480p"))?.state).toBe("removed");
    }),
);

it.effect("a 0.2.x file's flat settings come over, its download window's extras too", () =>
  Effect.gen(function* () {
    const { plan, value, settings, device } = yield* imported(
      fixture("settings-0.2.x.json"),
      linux,
    );
    const p = yield* plan(video);
    expect(p.folder.value).toBe("/home/ann/Videos/Arroxy");
    expect(p.choices["extras.description"]?.value).toBe(true);
    expect(yield* value("route")).toEqual({ _tag: "proxy", url: "http://127.0.0.1:8080" });
    expect(yield* value("cookies_file")).toBe("/home/ann/cookies.txt");
    expect((yield* settings.deviceRecord(device, device))?.spec).toMatchObject({
      clipboardWatch: false,
      theme: "dark",
      language: "uk",
      closeToTray: true,
    });
  }),
);

it.effect(
  "the report says what came over and what stayed, and translate keeps where old downloads went, the heartbeat days and whether usage reports stay on",
  () =>
    Effect.gen(function* () {
      const changed = yield* imported(fixture("settings-0.7.4-changed.json"));
      // Twelve settings besides the sign-in source: the folder, the
      // template, speed limit, proxy, SDR, the user's own FFmpeg, the hotkey
      // off, dark, Aurora, zoom, Polish and quit on close.
      // Six profiles, as the question's six rows: three made, one changed,
      // one hidden and one shown.
      expect(changed.report.came).toEqual({
        settings: 13,
        profiles: 6,
        signInSource: true,
        folder: "/Users/ann/Movies/Arroxy",
      });
      const left = [
        { code: "profile_subfolder", profile: "Lectures" },
        { code: "own_pace" },
        { code: "queue" },
        { code: "history" },
        { code: "explore_sign_ins" },
      ];
      expect(changed.report.left).toEqual(expect.arrayContaining(left));
      expect(changed.report.left.length).toBe(left.length);
      expect(changed.translated.usageReports).toBe(false);
      expect(changed.translated.folders).toEqual(
        expect.arrayContaining([
          "/Users/ann/Movies/Arroxy",
          "/Users/ann/Movies/Arroxy/Balanced 720p",
          "/Users/ann/Movies/Arroxy/Lectures",
        ]),
      );
      // A built-in changed and hidden is one profile brought, not two.
      const hiddenToo = yield* imported(
        edited("settings-0.7.4-changed.json", (f) => {
          f.profiles.enabledOverrides["hd-1080"] = false;
        }),
      );
      expect(hiddenToo.report.came.profiles).toBe(6);
      const untouched = yield* imported(fixture("settings-0.7.4-untouched.json"));
      // Its look, which it had without anyone picking it.
      expect(untouched.report.came).toEqual({
        settings: 1,
        profiles: 0,
        signInSource: false,
      });
      expect(untouched.translated.usageReports).toBe(true);
      expect(untouched.translated.days).toEqual({ first: "2026-09-14", last: "2026-11-02" });
      // Before 0.7.1 only the last day was kept.
      const lastOnly = edited("settings-0.7.4-untouched.json", (f) => {
        delete f.common.firstHeartbeatDay;
      });
      expect(translate({ read: { _tag: "text", text: lastOnly }, ...mac }).days).toEqual({
        last: "2026-11-02",
      });
      // A file that never mentions usage reports had them on.
      const silent = edited("settings-0.7.4-untouched.json", (f) => {
        delete f.common.analyticsEnabled;
      });
      expect(translate({ read: { _tag: "text", text: silent }, ...mac }).usageReports).toBe(true);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["Aurora from before 0.6, which had no other style", undefined, "aurora"],
  ["Minimal", "minimal", undefined],
] as const)("someone who had %s there has the same look here", ([, style, theme]) =>
  Effect.gen(function* () {
    const { settings, device } = yield* imported(
      edited("settings-0.7.4-untouched.json", (f) => {
        if (style === undefined) delete f.common.uiStyle;
        else f.common.uiStyle = style;
      }),
    );
    const spec = (yield* settings.deviceRecord(device, device))?.spec;
    expect([spec?.["lightTheme"], spec?.["darkTheme"]]).toEqual([theme, theme]);
  }),
);

it.effect(
  "whether Explore was turned off there is read from its settings, no where they can't be",
  () =>
    Effect.gen(function* () {
      const off = (content: Parameters<typeof oldFolder>[0]) =>
        Effect.flatMap(oldFolder(content), (old) => exploreWasOff(dataFolderFiles, old));
      const set = (exploreEnabled: boolean) =>
        edited("settings-0.7.4-changed.json", (f) => Object.assign(f.common, { exploreEnabled }));
      expect(yield* off(set(false))).toBe(true);
      expect(yield* off(set(true))).toBe(false);
      expect(yield* off('{"common": {')).toBe(false);
      expect(yield* off({ folder: true })).toBe(false);
    }),
);

it("Explore turned off there is named among what stays behind, and only then", () => {
  const left = (explore: object) =>
    translate({
      read: {
        _tag: "text",
        text: edited("settings-0.7.4-changed.json", (f) => Object.assign(f.common, explore)),
      },
      ...mac,
    }).left.map((l) => l.code);
  expect(left({ exploreEnabled: false })).toContain("explore_hidden");
  expect(left({ exploreEnabled: true })).not.toContain("explore_hidden");
  expect(left({})).not.toContain("explore_hidden");
});

it("old download folders inside old Arroxy's own folder aren't kept", () => {
  const text = edited("settings-0.7.4-untouched.json", (f) => {
    f.common.defaultOutputDir = "/Users/ann/Library/Application Support/arroxy/Downloads";
  });
  const { folders } = translate({ read: { _tag: "text", text }, ...mac });
  expect(folders.some((d) => d.includes("Application Support"))).toBe(false);
});

it.effect(
  "each changed setting comes over with the value set in Settings, but how many at once and how gently, which start as this Arroxy's own",
  () =>
    Effect.gen(function* () {
      const { value, settings, device, plan, report } = yield* imported(
        edited("settings-0.7.4-changed.json", (f) => {
          f.common.autoRemoveCompleted = true;
          f.common.exploreSearchEngine = "google";
        }),
      );
      expect(yield* value("route")).toEqual({ _tag: "proxy", url: "socks5h://127.0.0.1:1080" });
      expect(yield* value("speed_limit")).toBe(2 * 1024 * 1024); // "2M", as yt-dlp counts
      expect(yield* value("load_limit")).toBe(250);
      for (const key of ["gentle", "slots.network", "connections", "slots.probe"] as const)
        expect(yield* value(key)).toBeUndefined();
      expect(report.left.filter((l) => l.code === "own_pace")).toEqual([{ code: "own_pace" }]);
      expect(yield* value("tools.ffmpeg")).toBe("/opt/homebrew/bin/ffmpeg");
      expect(yield* value("remove_done")).toBe(true);
      expect((yield* settings.deviceRecord(device, device))?.spec).toMatchObject({
        theme: "dark",
        zoom: 110,
        language: "pl",
        closeToTray: false,
        hotkeyOn: false,
        searchEngine: "google",
      });
      // The batch window's last run, with its description on, isn't a
      // setting; its playlist file off is one, which quick downloads read too.
      const p = yield* plan(video, { profile: "builtin.720p" });
      expect(p.choices["extras.description"]?.source).toBe("automatic");
      expect((yield* settings.defaultsRecord("general")).spec.choices?.["extras.playlist"]).toBe(
        false,
      );
    }),
);

it.effect("surround sound picked in Settings holds for a built-in that says nothing of it", () =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      f.common.nativeAudioPreference = "surround";
    });
    const { plan } = yield* imported(text);
    expect(picked(yield* plan(video, { profile: "builtin.1080p" }))).toEqual(["1080-vp9", "eac3"]);
  }),
);

type Unset =
  | readonly ["setting", string]
  | readonly ["defaults" | "general", string]
  | readonly ["device", string]
  | undefined;
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each<readonly [string, object, object, Unset]>([
  [
    "custom pacing",
    { networkPacingPreset: "custom", pacingSleepRequests: 2 },
    { code: "own_pace" },
    ["setting", "gentle"],
  ],
  [
    "careful pacing",
    { networkPacingPreset: "careful" },
    { code: "own_pace" },
    ["setting", "gentle"],
  ],
  [
    "connections of a download",
    { downloadConnections: 4 },
    { code: "own_pace" },
    ["setting", "connections"],
  ],
  [
    "downloads at once",
    { concurrentDownloads: 3 },
    { code: "own_pace" },
    ["setting", "slots.network"],
  ],
  ["look-ups at once", { concurrentProbes: 3 }, { code: "own_pace" }, ["setting", "slots.probe"]],
  ["automatic retries", { autoRetryAttempts: 3 }, { code: "retry_count" }, undefined],
  [
    "a list's title in a folder below the first",
    { filenameTemplate: "{uploader}/{playlist_title}/{title}" },
    { code: "template_unfit", template: "{uploader}/{playlist_title}/{title}" },
    ["general", "names.item"],
  ],
  [
    "a folder inside old Arroxy's",
    { defaultOutputDir: "/Users/ann/Library/Application Support/arroxy/Downloads" },
    {
      code: "inside_old_folder",
      setting: "folder",
      path: "/Users/ann/Library/Application Support/arroxy/Downloads",
    },
    ["defaults", "folder"],
  ],
  [
    "an ffprobe with no FFmpeg beside it",
    { binaryOverrides: { ffprobe: "/opt/ffprobe/ffprobe" } },
    { code: "ffprobe_only", path: "/opt/ffprobe/ffprobe" },
    ["setting", "tools.ffmpeg"],
  ],
  [
    "a Ctrl hotkey on macOS",
    { hotkeyAccelerator: "Ctrl+Shift+D" },
    { code: "hotkey_unfit" },
    ["device", "hotkey"],
  ],
  [
    "macOS's screenshot keys as a hotkey",
    { hotkeyAccelerator: "CommandOrControl+Shift+3" },
    { code: "hotkey_unfit" },
    ["device", "hotkey"],
  ],
])("what has no place is left behind, named: %s", ([, common, line, unset]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      Object.assign(f.common, common);
    });
    const { report, settings, value, device } = yield* imported(text);
    expect(report.left).toContainEqual(line);
    if (unset === undefined) return;
    const [where, key] = unset;
    const now =
      where === "setting"
        ? yield* value(key as never)
        : where === "device"
          ? (yield* settings.deviceRecord(device, device))?.spec[key]
          : (yield* settings.defaultsRecord(where === "general" ? "general" : undefined)).spec
              .choices?.[key];
    expect(now).toBeUndefined();
  }),
);

// Old Arroxy passed its proxy address to yt-dlp as typed; each usable
// form comes over with its scheme, in one its tools read.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["127.0.0.1:1080", "http://127.0.0.1:1080"],
  ["  127.0.0.1:1080 ", "http://127.0.0.1:1080"],
  ["socks5h://10.0.0.1:1080", "socks5h://10.0.0.1:1080"],
  ["socks://10.0.0.1:1080", "socks5h://10.0.0.1:1080"],
] as const)("an old proxy address typed as %s comes over as %s", ([typed, url]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      f.common.proxyUrl = typed;
    });
    const { report, value } = yield* imported(text);
    expect(yield* value("route")).toEqual({ _tag: "proxy", url });
    expect(report.left.filter((l) => l.code.includes("proxy"))).toEqual([]);
  }),
);

// The templates 0.7.4's changelog, README and tests show, on a video that
// names its artist and on one that doesn't.  `{track}` was the song's name
// there, which nothing here holds, so its title stands in, and `{artist}` the
// uploader where a site names no artist.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["{artist}/{album}/{track} [{id}]", "Artist/Song [abc123]", "Uploader/Song [abc123]"],
  ["{artist} - {track}", "Artist - Song", "Uploader - Song"],
  ["{uploader} - {title}", "Uploader - Song", "Uploader - Song"],
  ["{uploader}/{title} [{id}]", "Uploader/Song [abc123]", "Uploader/Song [abc123]"],
  ["{playlist_title}/{playlist_index} - {title} [{id}]", "Song [abc123]", "Song [abc123]"],
] as const)(
  "an old template names a video's file by its artist, or its uploader where it has none, and by its title for the track: %s",
  ([typed, song, plain]) =>
    Effect.gen(function* () {
      const text = edited("settings-0.7.4-untouched.json", (f) => {
        f.common.filenameTemplate = typed;
      });
      const { report, plan } = yield* imported(text);
      expect(report.left.filter((l) => l.code.startsWith("template"))).toEqual([]);
      const name = (catalog: object) =>
        Effect.map(
          plan({
            ...video,
            catalog: { title: "Song", uploader: "Uploader", ...catalog },
          } as Offer),
          (p) => fileOf(p),
        );
      expect(yield* name({ artist: "Artist" })).toBe(song);
      expect(yield* name({})).toBe(plain);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  // Every video without a song's name would say its title twice.
  ["{title} - {track}", undefined, { code: "template_unfit", template: "{title} - {track}" }],
  // `youtube` where old Arroxy said `youtube.com`.
  ["{site}/{title}", "{site}/{title}", { code: "template_site" }],
] as const)("an old template that names files otherwise here says so: %s", ([typed, item, line]) =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-untouched.json", (f) => {
      f.common.filenameTemplate = typed;
    });
    const { report, settings } = yield* imported(text);
    expect(report.left).toContainEqual(line);
    expect((yield* settings.defaultsRecord("general")).spec.choices?.["names.item"]).toBe(item);
  }),
);

// Leaving one behind would send every request out directly, showing the
// person's own address.  Old Arroxy saved the field on every keystroke.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a SOCKS4 one", "socks4://10.0.0.1:1080", "socks4"],
  ["one with a path", "http://10.0.0.1:8080/proxy.pac", "unreadable"],
  ["one typed only as far as its scheme", "http://", "unreadable"],
  ["one with no scheme before its ://", "://10.0.0.1:8080", "unreadable"],
] as const)(
  "a proxy address Arroxy can't use comes over as it was, and what needs the network waits on it, saying why: %s",
  ([, typed, why]) =>
    Effect.gen(function* () {
      const text = edited("settings-0.7.4-untouched.json", (f) => {
        f.common.proxyUrl = typed;
      });
      const { report, value } = yield* imported(text);
      const route = yield* value("route");
      expect(route).toEqual({ _tag: "proxy", url: typed });
      expect(report.left.filter((l) => l.code.includes("proxy"))).toEqual([]);
      const routes = makeRoutes(() => Effect.void);
      expect(yield* routes.gate(route as Route, 0)).toMatchObject({
        code: "proxy_unusable",
        params: { route: typed.startsWith("socks") ? "socks_proxy" : "http_proxy", why },
      });
    }),
);

it.effect("a bad value drops only itself; a malformed usage reports switch keeps them off", () =>
  Effect.gen(function* () {
    const text = edited("settings-0.7.4-changed.json", (f) => {
      f.common.proxyUrl = 5;
      f.common.uiZoom = "big";
      f.common.analyticsEnabled = "no";
      f.profiles.custom[0].media.tier = "1080p";
    });
    const { value, settings, device, plan, translated } = yield* imported(text);
    expect(yield* value("route")).toBeUndefined();
    expect(yield* value("speed_limit")).toBe(2 * 1024 * 1024);
    const spec = (yield* settings.deviceRecord(device, device))?.spec;
    expect(spec?.["zoom"]).toBeUndefined();
    expect(spec?.["theme"]).toBe("dark");
    // A malformed usage reports switch keeps them off.
    expect(translated.usageReports).toBe(false);
    const lectures = yield* plan(video);
    expect(lectures.choices["quality.height"]?.source).toBe("automatic");
    expect(lectures.container.video).toBe("mkv");
  }),
);

it.effect(
  "a write Settings refuses is named with its reason and path, and the rest still land",
  () =>
    Effect.gen(function* () {
      const { value, report, active } = yield* imported(
        fixture("settings-0.7.4-windows.json"),
        windows,
        () => Effect.succeed("not_executable"),
      );
      expect(yield* value("tools.yt-dlp")).toBeUndefined();
      expect(report.left).toContainEqual({
        code: "refused",
        setting: "tools.yt-dlp",
        path: "D:\\Tools\\yt-dlp.exe",
        reason: "not_executable",
      });
      expect(report.came.profiles).toBe(1);
      expect(active).toBe("builtin.1080p");
    }),
);

// Bug: old Arroxy's profile folder was free text, and one that isn't a full
// path went with no word, so the profile saved to the default folder unsaid.
it.effect(
  "a profile's own folder that isn't a full path is named as refused, and the profile still comes over",
  () =>
    Effect.gen(function* () {
      const { report } = yield* imported(
        edited("settings-0.7.4-windows.json", (f) => {
          f.profiles.custom[0].output.dir = "%USERPROFILE%\\Videos\\Archive";
        }),
        windows,
      );
      expect(report.left).toContainEqual({
        code: "refused",
        profile: "Archive",
        setting: "folder",
        path: "%USERPROFILE%\\Videos\\Archive",
        reason: "relative",
      });
      expect(report.came.profiles).toBe(1);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["unreadable", { _tag: "unreadable", reason: "permission" } as const, "permission"],
  ["too large", `{"common":{"language":"${"x".repeat(1024 * 1024)}"}}`, "too_large"],
  ["not JSON", '{"common": {', "unparsable"],
  ["not an object", "[1, 2]", "unparsable"],
] as const)(
  "nothing comes over from a file that is %s, and usage reports stay off",
  ([, read, reason]) =>
    Effect.gen(function* () {
      const { report, translated, settings } = yield* imported(read);
      expect(report).toEqual({
        came: { settings: 0, profiles: 0, signInSource: false },
        left: [],
        failed: reason,
      });
      expect(translated.usageReports).toBe(false);
      expect((yield* settings.defaultsRecord()).spec).toEqual({});
    }),
);

it("a pathological template and deeply nested values end, each dropped or left behind", () => {
  const nested = `${"[".repeat(400_000)}${"]".repeat(400_000)}`;
  const deep = translate({
    read: { _tag: "text", text: `{"common":{"binaryOverrides":${nested}}}` },
    ...mac,
  });
  expect(deep.failed).toBeUndefined();
  // Under the 1 MiB cap, so every value is read.
  const braces = translate({
    read: {
      _tag: "text",
      text: JSON.stringify({
        common: {
          filenameTemplate: `${"{title".repeat(30_000)}${"}".repeat(30_000)}`,
          hotkeyAccelerator: "+".repeat(50_000),
          limitRate: `${"9".repeat(50_000)}.${"9".repeat(50_000)}`,
        },
        profiles: {
          custom: [
            {
              id: "x",
              name: "X",
              icon: "deep",
              media: { kind: "audio-only", audio: { bitrateKbps: [[[[[]]]]] } },
              filename: { kind: "custom", template: "{".repeat(100_000) },
            },
            // Every token known, so the whole of it reaches the new parser.
            {
              id: "y",
              name: "Y",
              filename: { kind: "custom", template: `${"{title}/".repeat(25_000)}..` },
            },
          ],
        },
        // Spliced in as text: JSON.stringify recurses, and a small stack overflows on it.
      }).replace('"deep"', `${"[".repeat(5_000)}${"]".repeat(5_000)}`),
    },
    ...mac,
  });
  expect(braces.failed).toBeUndefined();
  // A profile's own lines ride on its write.
  expect([...braces.left, ...braces.writes.flatMap((w) => w.lines)]).toEqual(
    expect.arrayContaining([
      { code: "template_unfit" },
      { code: "template_unfit", profile: "X" },
      { code: "icon_unfit", profile: "X" },
      { code: "template_unfit", profile: "Y" },
      { code: "hotkey_unfit" },
    ]),
  );
});

// ---- The first start records old Arroxy; nothing comes over until the
// user answers the import's question.

const AT = 1_800_000_000_000_000; // 2027-01-15, in microseconds
const AT_DAY = "2027-01-15";
const tempDir = (prefix: string) =>
  Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), prefix))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
// Old Arroxy's folder, its settings.json holding `content`, or a folder by
// that name.
const oldFolder = (content: string | { readonly folder: true }) =>
  Effect.gen(function* () {
    const old = yield* tempDir("arroxy-old-");
    const file = path.join(old, "settings.json");
    if (typeof content === "string") fs.writeFileSync(file, content);
    else fs.mkdirSync(file);
    return old;
  });
// A start of the core on `dir`, wired as the daemon wires it: its database,
// built on the first start looking in a place that holds nothing and then
// in `old`, or in `places`; Settings; and Host asking the import's
// question.  Run `f` on it in a scope of its own, as a start runs.
type Core = {
  readonly settings: ReturnType<typeof makeSettings>;
  readonly host: ReturnType<typeof makeHost>;
  readonly value: (key: string) => Effect.Effect<unknown, unknown>;
  readonly updated: Effect.Effect<Record<string, unknown> | undefined>;
  readonly welcome: Effect.Effect<
    { readonly params: { steps: Array<string>; asks: Array<string> } } | undefined,
    unknown
  >;
  readonly openWindow: Effect.Effect<void, unknown>;
  readonly finish: Effect.Effect<void, unknown>;
  /** The settings and defaults the usage reports this core starts to send name as changed. */
  readonly saidChanged: Effect.Effect<ReadonlyArray<string>, unknown>;
  readonly row: Effect.Effect<
    { told_version: string | null; first_day: string | null; last_day: string | null },
    unknown
  >;
};
const onCore = <A>(
  dir: string,
  old: string,
  f: (c: Core) => Effect.Effect<A, unknown>,
  o: {
    readonly files?: Pick<Files, "lstat" | "read">;
    readonly ownToolCheck?: OwnToolCheck;
    readonly places?: ReadonlyArray<string>;
    readonly loginUnsupported?: LoginUnsupported;
  } = {},
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const files = o.files ?? dataFolderFiles;
      const homes = Effect.succeed(mac.homes);
      const db = yield* openDatabase(dir, AT, () => Effect.void, {
        onCreate: findOldArroxy({
          places: o.places ?? [path.join(old, "none"), old],
          platform: "darwin",
          homes,
          files,
          at: AT,
        }),
      });
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const settings = makeSettings(db.sql, yield* makeHub, {
        ownToolCheck: o.ownToolCheck ?? anyTool,
        os: hotkeyOsOf("darwin"),
        ...(o.loginUnsupported === undefined ? {} : { loginUnsupported: o.loginUnsupported }),
        firstStartFacts: () => Effect.suspend(() => host.firstStartFacts),
        firstStartDone: () => Effect.suspend(() => host.firstStartDone),
      });
      // The collector: `sent` once a usage mark reached it.
      const sent = yield* Deferred.make<void>();
      const collector = yield* Effect.acquireRelease(
        Effect.callback<http.Server>((resume) => {
          const s = http.createServer((req, res) => {
            if (req.url?.includes("sid=arroxy-used")) Deferred.doneUnsafe(sent, Effect.void);
            res.writeHead(204).end();
          });
          s.listen(0, "127.0.0.1", () => resume(Effect.succeed(s)));
        }),
        (s) => Effect.sync(() => (s.closeAllConnections(), s.close())),
      );
      const machine = {
        sql: db.sql,
        routeTo: () => Effect.succeed({ _tag: "direct" as const }),
        wanted: () => Effect.succeed(false),
        stamp: Effect.succeed(AT),
        search: false as const,
      };
      const host = makeHost(() => Effect.void, machine, {
        sql: db.sql,
        version: "1.0.0",
        changed: settings.changed,
        reports: { url: `http://127.0.0.1:${(collector.address() as AddressInfo).port}/collect` },
        region: () => Promise.resolve({ locale: "en", regions: ["US"], timeZone: undefined }),
        oldArroxy: oldArroxyQuestion({ sql: db.sql, settings, platform: "darwin", homes, files }),
        firstStart: { questions: settings.coreQuestions, answer: settings.answerFirstStart },
      });
      return yield* f({
        settings,
        host,
        value: (key) =>
          Effect.map(
            settings.settingRecord(key as Parameters<typeof settings.settingRecord>[0]),
            (r) => r.spec.value,
          ),
        welcome: Effect.gen(function* () {
          const device = yield* settings.thisDevice;
          const record = yield* settings.deviceRecord(device, device);
          return (record?.notices ?? []).find((n) => n.code === "welcome") as
            | { readonly params: { steps: Array<string>; asks: Array<string> } }
            | undefined;
        }),
        openWindow: Effect.gen(function* () {
          yield* settings.windowOpened(yield* settings.thisDevice, AT);
        }),
        finish: Effect.gen(function* () {
          const device = yield* settings.thisDevice;
          yield* settings.write(
            [{ ref: { _tag: "device", id: device }, patch: { dismiss: ["welcome"] } }],
            { dryRun: false, who: { device, client: "renderer" }, at: AT },
          );
        }),
        saidChanged: Effect.gen(function* () {
          yield* db.sql`DELETE FROM host_uses`;
          yield* host.start;
          // Every mark of the day is noted before the first goes out.
          yield* Deferred.await(sent);
          const rows = yield* db.sql<{ mark: string }>`SELECT mark FROM host_uses
            WHERE mark LIKE 'setting.%' OR mark LIKE 'default.%' ORDER BY mark`;
          return rows.map((r) => r.mark);
        }).pipe(Effect.scoped),
        updated: Effect.map(
          host.notices("person"),
          (ns) =>
            ns.find((n) => n.code === "updated" || n.code === "updated_asks") as
              | Record<string, unknown>
              | undefined,
        ),
        row: Effect.map(
          db.sql<{
            told_version: string | null;
            first_day: string | null;
            last_day: string | null;
          }>`
            SELECT told_version, first_day, last_day FROM host_heartbeat`,
          (rows) => rows[0]!,
        ),
      });
    }),
  );
const every = {
  groups: ["downloads", "network", "preferences", "sign_in", "tools"],
  profiles: [] as Array<string>,
};
// Old Arroxy's ids of the fixture's custom profiles and of its 1080p built-in.
const LECTURES = "3f6c2a9e-8b41-4d0e-9a7c-5e2f1b8d4c60"; // old Arroxy's active one
const CLIPS = "a1d07b55-2c3e-4f19-8e6a-0b9c4d7e2f13";
const changed = () => fixture("settings-0.7.4-changed.json");

it.effect(
  "a first start after old Arroxy writes no setting and asks: What's new offers the choice and Start fresh in place of Dismiss, the install's days kept",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(fixture("settings-0.7.4-untouched.json"));
      const dir = yield* tempDir("arroxy-data-");
      const seen = yield* onCore(dir, old, (c) =>
        Effect.gen(function* () {
          return {
            state: yield* c.host.importState,
            updated: yield* c.updated,
            usageReports: yield* c.value("usage_reports"),
            profiles: yield* c.settings.profileKeys({ builtIn: false }),
            row: yield* c.row,
          };
        }),
      );
      expect(seen).toMatchObject({
        state: "asking",
        updated: {
          code: "updated_asks",
          params: { version: "1.0.0" },
          importAsk: { second: false, signIns: false },
        },
        usageReports: undefined,
        profiles: [],
        row: { told_version: PREDECESSOR, first_day: "2026-09-14", last_day: "2026-11-02" },
      });
      expect(seen.updated?.["dismiss"]).toBeUndefined();
      // A fresh install has no question.
      const fresh = yield* onCore(
        yield* tempDir("arroxy-data-"),
        yield* tempDir("arroxy-old-"),
        (c) =>
          Effect.all({
            state: c.host.importState,
            updated: c.updated,
            question: c.host.importQuestion,
          }),
      );
      expect(fresh).toEqual({ state: "not_asked", updated: undefined, question: undefined });
    }),
);

// The share of people who change a setting decides which defaults are wrong,
// and most of those came over from old Arroxy, where the same value was its own.
it.effect(
  "what came over from old Arroxy is reported as changed only once the person changes it here, across a restart",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const dir = yield* tempDir("arroxy-data-");
      const write = (c: Core, patch: Record<string, unknown>) =>
        Effect.gen(function* () {
          const device = yield* c.settings.thisDevice;
          yield* c.settings.write([{ ref: { _tag: "device", id: device }, patch }], {
            dryRun: false,
            who: { device, client: "renderer" },
            at: AT,
          });
        });
      yield* onCore(dir, old, (c) =>
        Effect.gen(function* () {
          yield* write(c, { zoom: 125 });
          expect(yield* c.host.answerImport("everything")).toBe("done");
          const { settings, device, defaults } = yield* c.settings.changed;
          expect([settings.length, device.length, defaults.length].every((n) => n > 0)).toBe(true);
        }),
      );
      yield* onCore(dir, old, (c) =>
        Effect.gen(function* () {
          expect(yield* c.saidChanged).toEqual(["setting.zoom"]);
          yield* write(c, { zoom: null, lightTheme: "ocean" });
        }),
      );
      yield* onCore(dir, old, (c) =>
        Effect.map(c.saidChanged, (said) => expect(said).toEqual(["setting.light_theme"])),
      );
    }),
);

it.effect(
  "someone who changed only how downloads are paced or retried is offered no proxy and speed limit, and told both stay behind",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(
        edited("settings-0.7.4-untouched.json", (f) => {
          Object.assign(f.common, { concurrentDownloads: 3, autoRetryAttempts: 3 });
        }),
      );
      const q = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) => c.host.importQuestion);
      expect(q?.groups.map((g) => g.group)).not.toContain("network");
      expect(q?.left).toEqual(
        expect.arrayContaining([{ code: "own_pace" }, { code: "retry_count" }]),
      );
    }),
);

it.effect(
  "the question lists the settings by group and each old profile with something to bring, what it becomes and what stays behind",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const q = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) => c.host.importQuestion);
      const group = (g: string) => q?.groups.find((x) => x.group === g);
      expect(group("network")?.changes).toEqual(
        expect.arrayContaining([
          {
            on: "setting",
            key: "route",
            value: { _tag: "proxy", url: "socks5h://127.0.0.1:1080" },
          },
          { on: "setting", key: "speed_limit", value: 2 * 1024 * 1024 },
        ]),
      );
      expect(group("downloads")?.changes).toContainEqual({
        on: "defaults",
        key: "folder",
        value: expect.anything(),
      });
      expect(group("preferences")?.changes).toContainEqual({
        on: "device",
        key: "theme",
        value: "dark",
      });
      expect(q?.profiles).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: LECTURES, name: "Lectures", made: true, active: true }),
          expect.objectContaining({ id: CLIPS, name: "Clips", made: true, active: false }),
          expect.objectContaining({ id: "hd-1080", name: "Full HD (TV)", made: false }),
          expect.objectContaining({ id: "mp4-480", hidden: true }),
        ]),
      );
      // A built-in old Arroxy only hid or showed, under the name it shipped
      // with, changes nothing of Arroxy's built-in: its row says so.
      const row = (id: string) => q?.profiles.find((p) => p.id === id);
      expect(row("hd-1080")).toMatchObject({ changes: true, hidden: false, shown: false });
      expect(row("mp4-480")).toMatchObject({ changes: false, hidden: true, shown: false });
      expect(row("low-240")).toMatchObject({ changes: false, hidden: false, shown: true });
      expect(q?.profiles).toHaveLength(6);
      expect(q?.left).toEqual(
        expect.arrayContaining([
          { code: "queue" },
          { code: "history" },
          { code: "explore_sign_ins" },
        ]),
      );
    }),
);

it.effect(
  "a profile's row names each download choice Settings brings that the profile sets its own way, with the value a download with it reads",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const q = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) => c.host.importQuestion);
      // Old Arroxy named a download by the active profile's own template,
      // never by Settings' one with it: the welcome promised the uploader
      // folder while Lectures' downloads, as old Arroxy's, had none.
      expect(q?.groups.find((g) => g.group === "downloads")?.changes).toEqual(
        expect.arrayContaining([
          { on: "general", key: "names.item", value: "{uploader}/{title} [{id}]" },
          { on: "defaults", key: "quality.hdr", value: "avoid" },
        ]),
      );
      const row = (id: string) => q?.profiles.find((p) => p.id === id);
      // Lectures avoids HDR as Settings does, which it doesn't name.
      expect(row(LECTURES)?.over).toEqual([
        { key: "names.item", value: "{place:03} - {title} [{id}]" },
      ]);
      expect(row(CLIPS)?.over).toBeUndefined();
    }),
);

it.effect(
  "ticking the settings alone brings no profile and leaves this device's profile as it was",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const device = yield* c.settings.thisDevice;
          const before = yield* c.settings.activeProfile(device);
          const answered = yield* c.host.answerImport(every);
          return {
            answered,
            speedLimit: yield* c.value("speed_limit"),
            usageReports: yield* c.value("usage_reports"),
            made: yield* c.settings.profileKeys({ builtIn: false }),
            active: (yield* c.settings.activeProfile(device)) === before,
            state: yield* c.host.importState,
            updated: yield* c.updated,
          };
        }),
      );
      expect(seen).toMatchObject({
        answered: "done",
        speedLimit: 2 * 1024 * 1024,
        usageReports: false,
        made: [],
        active: true,
        state: "answered",
        updated: { dismiss: true, params: { imported: { came: { profiles: 0 } } } },
      });
      expect(seen.updated?.["importAsk"]).toBeUndefined();
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["old Arroxy's active one", LECTURES, "lectures", true],
  ["another", CLIPS, "clips", false],
] as const)(
  "ticking one profile, %s, brings it alone, and makes it this device's only if old Arroxy downloaded with it",
  ([, id, key, becomesActive]) =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const device = yield* c.settings.thisDevice;
          const before = yield* c.settings.activeProfile(device);
          yield* c.host.answerImport({ groups: [], profiles: [id] });
          return {
            made: yield* c.settings.profileKeys({ builtIn: false }),
            active: yield* c.settings.activeProfile(device),
            before,
            speedLimit: yield* c.value("speed_limit"),
          };
        }),
      );
      expect(seen.made).toEqual([key]);
      expect(seen.active).toBe(becomesActive ? key : seen.before);
      expect(seen.speedLimit).toBeUndefined();
    }),
);

// Bug: a profile whose name a removed one had kept was skipped.
it.effect("a profile named as one the user removed comes too, beside it", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        const who = { device: yield* c.settings.thisDevice, client: "renderer" };
        const ref = { _tag: "profile", key: "lectures" };
        const write = { dryRun: false, who, at: AT };
        yield* c.settings.write([{ ref, patch: { new: true, name: "Lectures" } }], write);
        yield* c.settings.remove([{ ref }], write);
        yield* c.host.answerImport({ groups: [], profiles: [LECTURES] });
        return {
          made: yield* c.settings.profileKeys({ builtIn: false }),
          report: (yield* c.updated)?.["params"],
        };
      }),
    );
    expect(seen).toMatchObject({
      made: ["lectures-2"],
      report: { imported: { came: { profiles: 1 } } },
    });
  }),
);

// Bug: a profile ticked alone went first in Profiles, above every built-in,
// because it was placed after the last profile placed, and none was.  And
// one old Arroxy showed after a built-in hidden here was listed as refused,
// though it came over.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "Clips, which old Arroxy showed after every built-in it had, goes after the last of them shown here",
    CLIPS,
    "clips",
    "builtin.subtitles",
  ],
  [
    "Clips, with the last of them hidden here since, goes after the one before it",
    CLIPS,
    "clips",
    "builtin.audio",
    "builtin.subtitles",
  ],
  ["Lectures, which old Arroxy showed first, goes first", LECTURES, "lectures", undefined],
] as const)(
  "ticking only a profile of several, %s, moves none the user didn't tick and is refused nothing",
  ([, id, key, after, hide]) =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          if (hide !== undefined)
            yield* c.settings.remove([{ ref: { _tag: "profile", key: hide } }], {
              dryRun: false,
              who: { device: yield* c.settings.thisDevice, client: "renderer" },
              at: AT,
            });
          const before = yield* c.settings.profileKeys();
          yield* c.host.answerImport({ groups: [], profiles: [id] });
          const updated = yield* c.updated;
          const params = updated?.["params"] as
            | { imported?: { left: ReadonlyArray<{ code: string }> } }
            | undefined;
          return { before, after: yield* c.settings.profileKeys(), left: params?.imported?.left };
        }),
      );
      expect(seen.left?.filter((l) => l.code === "refused")).toEqual([]);
      const at = after === undefined ? 0 : seen.before.indexOf(after) + 1;
      expect(seen.after).toEqual(seen.before.toSpliced(at, 0, key));
    }),
);

// One row for each sort of thing the import writes: a setting, a choice in
// the user's defaults, a preference of this device and a built-in profile.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "a setting",
    { ref: { _tag: "setting", key: "speed_limit" }, patch: { value: 1024 } },
    { code: "kept_yours", setting: "speed_limit" },
    (c: Core) => c.value("speed_limit"),
    1024,
  ],
  [
    "a choice of the user's defaults",
    { ref: { _tag: "defaults" }, patch: { choices: { "quality.hdr": "avoid" } } },
    { code: "kept_yours", setting: "quality.hdr" },
    (c: Core) => Effect.map(c.settings.defaultsRecord(), (r) => r.spec.choices?.["quality.hdr"]),
    "avoid",
  ],
  [
    "this device's preference",
    { ref: { _tag: "device", id: "THIS" }, patch: { theme: "light" } },
    { code: "kept_yours", setting: "theme" },
    (c: Core) =>
      Effect.flatMap(c.settings.thisDevice, (d) =>
        Effect.map(c.settings.deviceRecord(d, d), (r) => r?.spec["theme"]),
      ),
    "light",
  ],
  [
    "the look, by an accent alone,",
    { ref: { _tag: "device", id: "THIS" }, patch: { accent: 208 } },
    { code: "kept_yours", setting: "lightTheme" },
    (c: Core) =>
      Effect.flatMap(c.settings.thisDevice, (d) =>
        Effect.map(c.settings.deviceRecord(d, d), (r) => [
          r?.spec["accent"],
          r?.spec["lightTheme"],
          r?.spec["darkTheme"],
        ]),
      ),
    [208, undefined, undefined],
  ],
  [
    "a built-in profile",
    { ref: { _tag: "profile", key: "builtin.1080p" }, patch: { name: "My TV" } },
    { code: "kept_yours", profile: "Full HD (TV)" },
    (c: Core) => Effect.map(c.settings.profileRecord("builtin.1080p"), (r) => r?.message),
    "My TV",
  ],
] as const)(
  "%s the user changed here before answering stays theirs, and the account names it",
  ([, write, line, read, kept]) =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const device = yield* c.settings.thisDevice;
          const ref =
            write.ref._tag === "device" ? { _tag: "device", id: device } : (write.ref as never);
          yield* c.settings.write([{ ref, patch: write.patch }], {
            dryRun: false,
            who: { device, client: "renderer" },
            at: AT,
          });
          yield* c.host.answerImport({ ...every, profiles: ["hd-1080"] });
          const updated = yield* c.updated;
          return {
            value: yield* read(c),
            left: (updated?.["params"] as { imported?: { left: Array<unknown> } } | undefined)
              ?.imported?.left,
          };
        }),
      );
      expect(seen.value).toEqual(kept);
      expect(seen.left).toContainEqual(line);
    }),
);

it.effect("the answer reads old Arroxy's file as it is when the answer comes", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const speedLimit = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        yield* c.host.importQuestion;
        fs.writeFileSync(
          path.join(old, "settings.json"),
          edited("settings-0.7.4-changed.json", (f) => void (f.common.limitRate = "1M")),
        );
        yield* c.host.answerImport(every);
        return yield* c.value("speed_limit");
      }),
    );
    expect(speedLimit).toBe(1024 * 1024);
  }),
);

// What every answer to a file that can't be read leaves: none of what it
// ticked written, usage reports off, and why told: by the answer, its
// question still open, or by the account where the file is gone for good.
const answeredWith = (
  dir: string,
  old: string,
  reason: string,
  o: Parameters<typeof onCore>[3] = {},
  ticked: ImportTicked = every,
) =>
  Effect.gen(function* () {
    const seen = yield* onCore(
      dir,
      old,
      (c) =>
        Effect.gen(function* () {
          const answered = yield* c.host.answerImport(ticked);
          return {
            answered,
            state: yield* c.host.importState,
            brought: (yield* c.host.firstStartFacts).brought,
            speedLimit: yield* c.value("speed_limit"),
            usageReports: yield* c.value("usage_reports"),
            imported: ((yield* c.updated)?.["params"] as { imported?: unknown } | undefined)
              ?.imported,
          };
        }),
      o,
    );
    const gone = reason === "gone";
    expect(seen).toEqual({
      answered: gone ? "done" : { failed: reason },
      state: gone ? "answered" : "asking",
      brought: false,
      speedLimit: undefined,
      usageReports: false,
      imported: gone
        ? { came: { settings: 0, profiles: 0, signInSource: false }, left: [], failed: reason }
        : undefined,
    });
  });

// Bug: the failure was kept as the question's one answer, so old Arroxy's
// settings never came over.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["just failed", false],
  ["failed in an earlier release, which kept that as the answer", true],
] as const)(
  "after an answer that %s, the question is asked again, and an answer that can read the settings brings them",
  ([, kept]) =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const dir = yield* tempDir("arroxy-data-");
      const files = {
        lstat: dataFolderFiles.lstat,
        read: () => Effect.fail(Object.assign(new Error("EIO"), { code: "EIO" })),
      };
      yield* onCore(dir, old, (c) => c.host.answerImport(every), { files });
      if (kept)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const db = yield* openDatabase(dir, AT, () => Effect.void);
            if (db._tag !== "open") return yield* Effect.die(db.failure);
            // As 1.0.2 left it once What's new was dismissed.
            const upgrade = {
              place: old,
              report: {
                came: { settings: 0, profiles: 0, signInSource: false },
                left: [],
                failed: "io",
              },
              folders: [],
              brought: false,
              unticked: [],
            };
            yield* db.sql`UPDATE host_heartbeat
              SET told_version = '1.0.0', upgrade = ${JSON.stringify(upgrade)}`;
          }),
        );
      const seen = yield* onCore(dir, old, (c) =>
        Effect.gen(function* () {
          const asked = (yield* c.updated)?.["code"];
          const answered = yield* c.host.answerImport(every);
          return {
            asked,
            answered,
            speedLimit: yield* c.value("speed_limit"),
            told: (yield* c.updated)?.["code"],
          };
        }),
      );
      expect(seen).toEqual({
        asked: "updated_asks",
        answered: "done",
        speedLimit: 2 * 1024 * 1024,
        told: "updated",
      });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["removed before the answer", "gone", anyTool],
  ["a folder", { folder: true } as const, anyTool, "not_a_file"],
  ["too large", `{"common":{"x":"${"x".repeat(1024 * 1024)}"}}`, anyTool, "too_large"],
  ["not JSON", '{"common": {', anyTool, "unparsable"],
  [
    "readable, but the answer dies writing it",
    changed(),
    (() => Effect.die(new Error("defect"))) satisfies OwnToolCheck,
    "error",
  ],
] as const)("an answer to a settings.json that is %s brings nothing and says why", (row) =>
  Effect.gen(function* () {
    const dir = yield* tempDir("arroxy-data-");
    if (row.length === 3) {
      const old = yield* oldFolder(changed());
      yield* onCore(dir, old, () => Effect.void);
      fs.rmSync(path.join(old, "settings.json"));
      return yield* answeredWith(dir, old, "gone");
    }
    const [, content, check, reason] = row;
    return yield* answeredWith(dir, yield* oldFolder(content), reason, { ownToolCheck: check });
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["it may not read", "EACCES", "permission"],
  ["it may not open", "EPERM", "permission"],
  ["the disk fails", "EIO", "io"],
] as const)("an answer to a settings.json the read fails on as %s says why", ([, code, reason]) =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const files = {
      lstat: dataFolderFiles.lstat,
      read: () => Effect.fail(Object.assign(new Error(code), { code })),
    };
    yield* answeredWith(yield* tempDir("arroxy-data-"), old, reason, { files });
    // Bring over everything reads the file it brings, so it fails the same.
    yield* answeredWith(yield* tempDir("arroxy-data-"), old, reason, { files }, "everything");
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["an AI agent's answer over MCP", true, "mcp", "browser"],
  ["a paired device's answer", false, "phone", "browser"],
  ["a paired device's answer with a cookies file", false, "phone", "file"],
] as const)(
  "%s brings what was ticked and the person's own proxy, which the question names without its password, but says it was refused their own tools, never looked at, and their sign-in source, with the command that sets each",
  ([, own, client, source]) =>
    Effect.gen(function* () {
      const looked: Array<string> = [];
      const proxy = "http://me:secret@127.0.0.1:8080";
      const old = yield* oldFolder(
        edited("settings-0.7.4-changed.json", (f) => {
          Object.assign(f.common, { proxyUrl: proxy, cookiesMode: source });
        }),
      );
      const key = source === "file" ? "cookies_file" : "browser";
      const seen = yield* onCore(
        yield* tempDir("arroxy-data-"),
        old,
        (c) =>
          Effect.gen(function* () {
            const asked = (yield* c.host.importQuestion)?.groups.flatMap((g) => g.changes);
            yield* c.host.answerImport("everything", [], own, client);
            const { imported } = (yield* c.updated)!["params"] as {
              imported: {
                left: ReadonlyArray<{ setting?: string; reason?: string; command?: string }>;
              };
            };
            return {
              asked: asked?.find((a) => a.key === "route")?.value,
              route: yield* c.value("route"),
              speedLimit: yield* c.value("speed_limit"),
              theirs: [yield* c.value("tools.ffmpeg"), yield* c.value(key)],
              refused: imported.left.flatMap((l) =>
                l.reason === "this_device_only"
                  ? [l.command?.split(" ").slice(0, 4).join(" ")]
                  : [],
              ),
            };
          }),
        { ownToolCheck: (_tool, file) => Effect.sync(() => void looked.push(file)) },
      );
      expect(seen).toMatchObject({
        asked: { _tag: "proxy", url: "http://127.0.0.1:8080" },
        route: { _tag: "proxy", url: proxy },
        speedLimit: 2 * 1024 * 1024,
        theirs: [undefined, undefined],
        refused: expect.arrayContaining(
          ["tools.ffmpeg", key].map((k) => `arroxy setting set ${k}`),
        ),
      });
      expect(looked).toEqual([]);
    }),
);

it.effect(
  "Bring over everything brings what ticking every group and profile the file has does",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const answered = (ticked: (c: Core) => Effect.Effect<ImportTicked, unknown>) =>
        Effect.flatMap(tempDir("arroxy-data-"), (dir) =>
          onCore(dir, old, (c) =>
            Effect.gen(function* () {
              yield* c.host.answerImport(yield* ticked(c));
              return {
                imported: ((yield* c.updated)?.["params"] as { imported?: unknown } | undefined)
                  ?.imported,
                facts: yield* c.host.firstStartFacts,
                speedLimit: yield* c.value("speed_limit"),
              };
            }),
          ),
        );
      const ticked = yield* answered((c) =>
        Effect.map(c.host.importQuestion, (q) => ({
          groups: q!.groups.map((g) => g.group as string),
          profiles: q!.profiles.map((p) => p.id),
        })),
      );
      expect(ticked.facts).toMatchObject({ brought: true, unticked: [] });
      expect(yield* answered(() => Effect.succeed("everything" as const))).toEqual(ticked);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- its expects are answeredWith's
it.effect("an answer whose read hangs stops at its limit and says so", () =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const old = yield* oldFolder(changed());
    const dir = yield* tempDir("arroxy-data-");
    yield* onCore(dir, old, () => Effect.void);
    const files = {
      lstat: dataFolderFiles.lstat,
      read: () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
    };
    const answering = yield* Effect.forkChild(answeredWith(dir, old, "timed_out", { files }));
    yield* Deferred.await(reached);
    yield* TestClock.adjust(IMPORT_LIMIT);
    yield* Fiber.join(answering);
  }),
);

it.effect(
  "two answers at once write once: the second is refused, and nothing comes over twice",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const both = { ...every, profiles: [LECTURES] };
          const answers = yield* Effect.all(
            [c.host.answerImport(both), c.host.answerImport(both)],
            {
              concurrency: 2,
            },
          );
          return { answers, made: yield* c.settings.profileKeys({ builtIn: false }) };
        }),
      );
      expect(seen.answers.toSorted()).toEqual(["answered", "done"]);
      expect(seen.made).toEqual(["lectures"]);
    }),
);

// Spec §6b: after Bring over, first start asks again what was left behind.
it.effect("Bring over remembers the groups left unticked, which first start asks again", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        const before = yield* c.host.firstStartFacts;
        yield* c.host.answerImport({
          ...every,
          groups: every.groups.filter((g) => g !== "preferences"),
        });
        return { before, after: yield* c.host.firstStartFacts };
      }),
    );
    expect(seen.before).toMatchObject({ importState: "asking", reportsAsk: false });
    expect(seen.after).toMatchObject({
      importState: "answered",
      brought: true,
      unticked: ["preferences"],
    });
  }),
);

// Spec §6b: finishing first start ends What's new, which Done already showed,
// unless it still offers to choose the sites that read a browser's sign-ins.
it.effect("finishing first start ends What's new, except while it still offers a choice", () =>
  Effect.gen(function* () {
    const finished = (text: string) =>
      Effect.gen(function* () {
        const old = yield* oldFolder(text);
        return yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
          Effect.gen(function* () {
            yield* c.host.answerImport(every);
            yield* c.openWindow;
            const open = yield* c.welcome;
            yield* c.finish;
            return { open, after: yield* c.updated, again: yield* c.welcome };
          }),
        );
      });
    const plain = yield* finished(changed());
    expect(plain.open?.params.steps).toEqual(["news"]);
    expect(plain.after).toBeUndefined();
    expect(plain.again).toBeUndefined();

    const withBrowser = yield* finished(
      edited("settings-0.7.4-changed.json", (f) => {
        Object.assign(f.common, { cookiesMode: "browser" });
      }),
    );
    expect(withBrowser.after).toMatchObject({
      code: "updated",
      chooseSites: { browser: "firefox" },
    });
  }),
);

// The core's own first-start questions (first-start.ts): the queue's record
// asks each of every client, an agent's too, the import alone while it is
// open, until a client answers it; a window asks those that stood when its
// first start opened, so an answer never takes a step from under a person.
it.effect(
  "the core's first-start questions stand for every client until one answers each or a window finishes, and a window asks those that stood when it opened",
  () =>
    Effect.gen(function* () {
      const asked = (c: Core) =>
        Effect.map(c.host.notices("agent"), (ns) =>
          ns
            .map((n) => n.code)
            .filter((code) =>
              ["updated_asks", "download_folder_unanswered", "start_at_login_unanswered"].includes(
                code,
              ),
            ),
        );
      const write = (c: Core, ref: object, patch: object, at: number) =>
        Effect.flatMap(c.settings.thisDevice, (device) =>
          c.settings.write([{ ref, patch } as never], {
            dryRun: false,
            who: { device, client: "cli" },
            at: at as never,
          }),
        );
      const folder = { _tag: "defaults" };
      const login = { _tag: "setting", key: "start_at_login" };

      // After old Arroxy: the import alone, then the rest once it's answered.
      const old = yield* oldFolder(changed());
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const importing = yield* asked(c);
          yield* c.host.answerImport({ groups: [], profiles: [] });
          const fresh = yield* asked(c);
          yield* c.openWindow;
          // Answered from the CLI after the window opened: gone from the
          // queue, still asked in that window.
          yield* write(c, folder, { choices: { folder: "~/Videos/Arroxy" } }, AT + 1);
          yield* write(c, login, { value: false }, AT + 2);
          const answered = yield* asked(c);
          const open = yield* c.welcome;
          // Keep sorted by kind once answered answers nothing.
          const again = yield* c.host.dismiss(["download_folder_unanswered"]);
          return { importing, fresh, answered, open, again };
        }),
      );
      expect(seen.importing).toEqual(["updated_asks"]);
      expect(seen.fresh).toEqual(["download_folder_unanswered", "start_at_login_unanswered"]);
      expect(seen.answered).toEqual([]);
      expect(seen.open?.params).toMatchObject({ asks: ["folder", "login"] });
      expect(seen.again).toBe(false);

      // A window's Done ends every question still open.
      const done = yield* onCore(
        yield* tempDir("arroxy-data-"),
        yield* tempDir("arroxy-none-"),
        (c) =>
          Effect.gen(function* () {
            const before = yield* asked(c);
            yield* c.openWindow;
            yield* c.finish;
            return { before, after: yield* asked(c) };
          }),
      );
      expect(done).toEqual({
        before: ["download_folder_unanswered", "start_at_login_unanswered"],
        after: [],
      });

      // No old Arroxy: both at once.  Keep sorted by kind answers where
      // downloads go, leaving the defaults as they are; a window opened
      // after asks only what still stands; and where no login can start
      // Arroxy, nothing asks it.
      const none = yield* tempDir("arroxy-none-");
      const kept = yield* onCore(yield* tempDir("arroxy-data-"), none, (c) =>
        Effect.gen(function* () {
          const before = yield* asked(c);
          const dismissed = yield* c.host.dismiss(["download_folder_unanswered"]);
          yield* c.settings.windowOpened(yield* c.settings.thisDevice, (AT + 10) as never);
          return {
            before,
            dismissed,
            after: yield* asked(c),
            folder: (
              (yield* c.settings.defaultsRecord()).spec as { choices?: { folder?: unknown } }
            ).choices?.folder,
            open: yield* c.welcome,
          };
        }),
      );
      expect(kept).toMatchObject({
        before: ["download_folder_unanswered", "start_at_login_unanswered"],
        dismissed: true,
        after: ["start_at_login_unanswered"],
        open: { params: { asks: ["login"] } },
      });
      expect(kept.folder).toBeUndefined();
      const sandboxed = yield* onCore(
        yield* tempDir("arroxy-data-"),
        none,
        (c) => Effect.all({ asked: asked(c), open: Effect.andThen(c.openWindow, c.welcome) }),
        { loginUnsupported: "sandboxed" },
      );
      expect(sandboxed.asked).toEqual(["download_folder_unanswered"]);
      expect(sandboxed.open?.params).toMatchObject({ asks: ["folder"] });
    }),
);

it.effect("dismissing first start while the import's question is open leaves the question", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        yield* c.openWindow;
        const open = yield* c.welcome;
        yield* c.finish;
        return { open, updated: yield* c.updated, welcome: yield* c.welcome };
      }),
    );
    expect(seen.open?.params).toEqual({ steps: ["import"], asks: [], folders: expect.anything() });
    expect(seen.updated).toMatchObject({
      code: "updated_asks",
      importAsk: { second: false, signIns: false },
    });
    expect(seen.welcome).toBeUndefined();
  }),
);

it.effect("a restart before the answer still asks, and Dismiss doesn't end the question", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const dir = yield* tempDir("arroxy-data-");
    yield* onCore(dir, old, (c) => c.host.dismiss(["updated:1.0.0"]));
    const again = yield* onCore(dir, old, (c) =>
      Effect.all({ state: c.host.importState, updated: c.updated }),
    );
    expect(again).toMatchObject({
      state: "asking",
      updated: { importAsk: { second: false, signIns: false } },
    });
  }),
);

it.effect(
  "bringing only old downloads leaves every link one profile and offers the others, and Start fresh offers nothing",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const offered = (groups: ReadonlyArray<string>) =>
        Effect.flatMap(tempDir("arroxy-data-"), (dir) =>
          onCore(dir, old, (c) =>
            Effect.gen(function* () {
              yield* c.host.answerImport({ groups, profiles: [] });
              const device = yield* c.settings.thisDevice;
              const { music } = yield* c.settings.linkLines(device);
              const { notices } = (yield* c.settings.deviceRecord(device, device))!;
              return [music === undefined, notices.some((n) => n.code === "link_profiles")];
            }),
          ),
        );
      expect(yield* offered(["downloads"])).toEqual([true, true]);
      expect(yield* offered([])).toEqual([false, false]);
    }),
);

it.effect("Start fresh brings nothing and ends the question, the account dismissable", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        const answered = yield* c.host.answerImport({ groups: [], profiles: [] });
        return {
          answered,
          question: yield* c.host.importQuestion,
          speedLimit: yield* c.value("speed_limit"),
          updated: yield* c.updated,
        };
      }),
    );
    expect(seen).toMatchObject({
      answered: "done",
      question: undefined,
      speedLimit: undefined,
      updated: {
        dismiss: true,
        params: { imported: { came: { settings: 0, profiles: 0, signInSource: false }, left: [] } },
      },
    });
  }),
);

// Old Arroxy's off is read at the first start and kept whatever the answer,
// in a place whose law asks first and in one where reports go by default.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a place that asks first", ["DE"]],
  ["a place where they go by default", ["US"]],
] as const)(
  "old Arroxy's usage reports turned off stay off in %s, whatever the answer",
  ([, regions]) =>
    Effect.gen(function* () {
      const consent = makeConsent({
        region: () =>
          Promise.resolve({ locale: undefined, regions: [...regions], timeZone: undefined }),
        listed: () => [],
      });
      yield* consent.load;
      // What reports would do with the setting as it stands.
      const reports = (answer: unknown) => {
        const a = answer === undefined ? undefined : { allow: answer === true, words: WORDS };
        return { permit: consent.permit(a), notice: consent.notice(a) };
      };
      const off = yield* oldFolder(changed());
      const dir = yield* tempDir("arroxy-data-");
      const first = yield* onCore(dir, off, (c) => c.value("usage_reports"));
      const after = yield* onCore(dir, off, (c) =>
        Effect.andThen(c.host.answerImport({ groups: [], profiles: [] }), c.value("usage_reports")),
      );
      expect({ first: reports(first), after: reports(after) }).toEqual({
        first: { permit: undefined, notice: undefined },
        after: { permit: undefined, notice: undefined },
      });
      // So does one whose settings the first start couldn't read.
      const unreadable = {
        lstat: dataFolderFiles.lstat,
        read: () => Effect.fail(new Error("EIO")),
      };
      const unread = yield* onCore(
        yield* tempDir("arroxy-data-"),
        off,
        (c) => c.value("usage_reports"),
        { files: unreadable },
      );
      expect(reports(unread)).toEqual({ permit: undefined, notice: undefined });
      // Nor does an earlier release's first start, which left them unset
      // then, after an answer that fails or one that reads the off.
      for (const files of [unreadable, dataFolderFiles]) {
        const late = yield* onCore(
          yield* tempDir("arroxy-data-"),
          off,
          (c) =>
            Effect.gen(function* () {
              const device = yield* c.settings.thisDevice;
              yield* c.settings.write(
                [{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value: null } }],
                { dryRun: false, who: { device, client: "core" }, at: AT },
              );
              const before = yield* c.value("usage_reports");
              yield* c.host.answerImport(every);
              return { before, after: yield* c.value("usage_reports") };
            }),
          { files },
        );
        expect(late.before).toBeUndefined();
        expect(reports(late.after)).toEqual({ permit: undefined, notice: undefined });
      }
      // Old Arroxy's on leaves the place's own rule.
      const on = yield* onCore(
        yield* tempDir("arroxy-data-"),
        yield* oldFolder(fixture("settings-0.7.4-untouched.json")),
        (c) => c.value("usage_reports"),
      );
      expect(reports(on)).toEqual(
        regions[0] === "DE"
          ? { permit: undefined, notice: "ask" }
          : { permit: "default", notice: undefined },
      );
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- its expects are answeredWith's
it.effect(
  "an answer whose write hangs at a tool file's check stops at its limit, writing none of it",
  () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      // Its speed limit is written before its own FFmpeg's check, so a
      // cut-short answer that kept what it wrote would show it.
      const old = yield* oldFolder(changed());
      const answering = yield* Effect.forkChild(
        answeredWith(yield* tempDir("arroxy-data-"), old, "timed_out", {
          ownToolCheck: () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
        }),
      );
      yield* Deferred.await(reached);
      yield* TestClock.adjust(ANSWER_WRITE_LIMIT);
      yield* Fiber.join(answering);
    }),
);

it.effect(
  "old Arroxy's active profile has its row though it is a built-in it never changed, and ticked it becomes this device's",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(fixture("settings-0.7.4-windows.json"));
      const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
        Effect.gen(function* () {
          const q = yield* c.host.importQuestion;
          yield* c.host.answerImport({ groups: [], profiles: ["hd-1080"] });
          const device = yield* c.settings.thisDevice;
          return {
            row: q?.profiles.find((p) => p.id === "hd-1080"),
            active: yield* c.settings.activeProfile(device),
          };
        }),
      );
      expect(seen).toEqual({
        row: expect.objectContaining({ profile: "builtin.1080p", made: false, active: true }),
        active: "builtin.1080p",
      });
    }),
);

it.effect("a profile this device picked here stays its own, and the account names it", () =>
  Effect.gen(function* () {
    const old = yield* oldFolder(changed());
    const seen = yield* onCore(yield* tempDir("arroxy-data-"), old, (c) =>
      Effect.gen(function* () {
        const device = yield* c.settings.thisDevice;
        yield* c.settings.write(
          [{ ref: { _tag: "device", id: device }, patch: { activeProfile: "builtin.480p" } }],
          { dryRun: false, who: { device, client: "renderer" }, at: AT },
        );
        yield* c.host.answerImport({ groups: [], profiles: [LECTURES] });
        const updated = yield* c.updated;
        return {
          active: yield* c.settings.activeProfile(device),
          left: (updated?.["params"] as { imported?: { left: Array<unknown> } } | undefined)
            ?.imported?.left,
        };
      }),
    );
    expect(seen.active).toBe("builtin.480p");
    expect(seen.left).toContainEqual({ code: "kept_yours", setting: "activeProfile" });
  }),
);

it.effect(
  "a place whose check fails or never ends counts as holding the file, so the question is asked, of unknown age",
  () =>
    Effect.gen(function* () {
      const old = yield* oldFolder(changed());
      const failing = yield* onCore(
        yield* tempDir("arroxy-data-"),
        old,
        (c) => Effect.all({ state: c.host.importState, row: c.row }),
        {
          files: { lstat: () => Effect.fail(new Error("EIO")), read: dataFolderFiles.read },
          places: [path.join(old, "none")],
        },
      );
      expect(failing.state).toBe("asking");
      expect(failing.row.first_day).toBeNull();
      expect(failing.row.last_day! < AT_DAY).toBe(true);
      const reached = yield* Deferred.make<void>();
      const dir = yield* tempDir("arroxy-data-");
      const opening = yield* Effect.forkChild(
        onCore(dir, old, (c) => c.host.importState, {
          files: {
            lstat: () => Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
            read: dataFolderFiles.read,
          },
        }),
      );
      yield* Deferred.await(reached);
      yield* TestClock.adjust(IMPORT_LIMIT);
      expect(yield* Fiber.join(opening)).toBe("asking");
    }),
);

it.effect("of two places holding old Arroxy's settings, the first one's are asked about", () =>
  Effect.gen(function* () {
    const first = yield* oldFolder(
      edited("settings-0.7.4-changed.json", (f) => void (f.common.limitRate = "1M")),
    );
    const second = yield* oldFolder(changed());
    const speedLimit = yield* onCore(
      yield* tempDir("arroxy-data-"),
      first,
      (c) => Effect.andThen(c.host.answerImport(every), c.value("speed_limit")),
      { places: [first, second] },
    );
    expect(speedLimit).toBe(1024 * 1024);
  }),
);
