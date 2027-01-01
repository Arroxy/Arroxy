// A core for pictures of the Library: a few downloads, and beside them two
// folders of a person's own, one of them a course in sections, with what was
// watched of it, its subtitles and its documents.  All of it is invented, and
// its videos are made here: each a drawn landscape (@arroxy/dev/artwork) for as
// long as its name needs, silent, so the window plays them and shows a frame of
// each as it does of a real file.
//
// That takes an FFmpeg: the dev tools cache's where there is one
// (@arroxy/dev/tools), else the one this computer has (`ffmpeg` in PATH, with
// `ffprobe` beside it).  No downloader is needed: the downloads are plain files.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { artwork, palettes } from "@arroxy/dev/artwork";
import { type Context, type Obj, until } from "@arroxy/dev/build";
import { catalog, libraryLists, readme } from "@arroxy/dev/catalog";
import { startDaemon } from "@arroxy/dev/daemon";
import { endScenario } from "@arroxy/dev/journey";
import { finishFirstStart } from "@arroxy/dev/scenarios";
import { intake } from "@arroxy/dev/scenarios/feedbackIntake";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import { devToolsFolder } from "@arroxy/os/devTools";
import * as fixture from "../../fixture-site/src/site.ts";

type Sky = keyof typeof palettes;
type Lesson = {
  readonly title: string;
  readonly minutes: number;
  readonly sky: Sky;
};

/** The course: its folder's name, and its sections, each a folder of numbered lessons. */
export const course = {
  title: "Painting outdoors",
  sections: [
    {
      title: "1 First washes",
      lessons: [
        { title: "01 Brushes and paper", minutes: 9.4, sky: "morning" },
        { title: "02 A flat wash", minutes: 12.1, sky: "spring" },
        { title: "03 Soft edges", minutes: 10.7, sky: "dawn" },
      ],
    },
    {
      title: "2 Skies",
      lessons: [
        { title: "01 Clear evening", minutes: 14.2, sky: "sunset" },
        { title: "02 Clouds before rain", minutes: 16.5, sky: "storm" },
        { title: "03 The first stars", minutes: 11.3, sky: "night" },
      ],
    },
    {
      title: "3 Whole paintings",
      lessons: [
        { title: "01 Hills at dusk", minutes: 21.6, sky: "dusk" },
        { title: "02 A rainy valley", minutes: 24.9, sky: "rain" },
      ],
    },
  ],
} as const satisfies {
  readonly title: string;
  readonly sections: ReadonlyArray<{
    readonly title: string;
    readonly lessons: ReadonlyArray<Lesson>;
  }>;
};
const lessons = course.sections.flatMap((s): ReadonlyArray<Lesson> => s.lessons);
/** The lesson the pictures play: it was left midway, `at` so many seconds, and has subtitles in two languages and a PDF. */
export const lesson = { title: course.sections[1].lessons[1].title, section: 1, at: 312 } as const;

const videos: ReadonlyArray<Lesson> = [
  { title: "Birthday at the lake", minutes: 18.3, sky: "dusk" },
  { title: "Two weeks by the sea", minutes: 41.8, sky: "neon" },
  { title: "Grandpa's orchard", minutes: 7.6, sky: "storm" },
];

// What the lesson says around where it was left, by its file's own clock.
const said = [
  [
    300,
    "Wet the whole sky before you touch the blue.",
    "Moja todo el cielo antes de tocar el azul.",
  ],
  [306, "Keep the brush almost flat.", "Mantén el pincel casi plano."],
  [
    310,
    "Let the grey run down into the warm colour.",
    "Deja que el gris baje hacia el color cálido.",
  ],
  [318, "Tilt the paper, and wait.", "Inclina el papel y espera."],
] as const;
const clock = (s: number) =>
  `${[s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":")},000`;
const srt = (words: 1 | 2) =>
  said
    .map(([at, ...text], i) => {
      const end = said[i + 1]?.[0] ?? at + 6;
      return `${i + 1}\n${clock(at)} --> ${clock(end)}\n${text[words - 1]}\n`;
    })
    .join("\n");

// A PDF of one empty page, filled up to `kilobytes`, as a document of its name would be.
const pdf = (kilobytes: number) => PAGE + `%${" ".repeat(kilobytes * 1000 - PAGE.length - 2)}\n`;
const PAGE = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj
trailer<</Root 1 0 R>>
`;

/** Whether an FFmpeg is here to make the videos with. */
export const canMakeLibrary = (): boolean =>
  devToolsFolder() !== undefined || ownFfmpeg() !== undefined;
const ownFfmpeg = () =>
  (process.env["PATH"] ?? "")
    .split(path.delimiter)
    .map((dir) => path.join(dir, "ffmpeg"))
    .find((f) => fs.existsSync(f) && fs.existsSync(path.join(path.dirname(f), "ffprobe")));

type Ffmpeg = {
  readonly file: string;
  readonly env: NodeJS.ProcessEnv;
  /** The cache it is from, which the core then gets its tools from. */
  readonly cache?: string;
};
const ffmpegIn = async (folder: string): Promise<Ffmpeg> => {
  if (devToolsFolder() === undefined) {
    const file = ownFfmpeg();
    if (file === undefined)
      throw new Error(
        "Pictures of the Library need ffmpeg and ffprobe in PATH, or ARROXY_DEV_TOOLS",
      );
    return { file, env: process.env };
  }
  const cache = devToolsCache();
  const dir = path.join(folder, "ffmpeg");
  fs.mkdirSync(dir);
  const { files, env } = await unpackDevTool("ffmpeg", dir, cache);
  return { file: files["ffmpeg"]!, env: { PATH: "/usr/bin:/bin", ...env }, cache };
};

// Each made once in a run, by its name, whose pictures take several cores.
const films = new Map<string, Uint8Array>();
// One drawn picture a second, which a player can go to any second of.
const film = (ff: Ffmpeg, to: string, { title, minutes, sky }: Lesson) => {
  const made = films.get(title);
  if (made !== undefined) return fs.writeFileSync(to, made);
  const art = `${to}.png`;
  fs.writeFileSync(art, artwork(title, palettes[sky], 1280));
  const args = (words: string) => words.split(" ");
  execFileSync(
    ff.file,
    [
      ...args("-nostdin -hide_banner -v error -y -loop 1 -framerate 1 -i"),
      art,
      ...args("-f lavfi -i anullsrc=r=44100:cl=mono -t"),
      String(Math.round(minutes * 60)),
      ...args("-c:v libx264 -preset veryfast -tune stillimage -pix_fmt yuv420p -g 60 -c:a aac"),
      ...args("-b:a 32k -movflags +faststart"),
      to,
    ],
    { env: ff.env },
  );
  fs.rmSync(art);
  films.set(title, fs.readFileSync(to));
};

// The person's two folders, in their home.
const makeFolders = (ff: Ffmpeg, home: string) => {
  const courses = path.join(home, "Courses");
  const family = path.join(home, "Family videos");
  const at = path.join(courses, course.title);
  for (const s of course.sections) {
    const dir = path.join(at, s.title);
    fs.mkdirSync(dir, { recursive: true });
    for (const l of s.lessons) film(ff, path.join(dir, `${l.title}.mp4`), l);
  }
  fs.writeFileSync(path.join(at, "Materials list.pdf"), pdf(184));
  const its = path.join(at, course.sections[lesson.section].title, lesson.title);
  fs.writeFileSync(`${its}.pdf`, pdf(412));
  fs.writeFileSync(`${its}.en.srt`, srt(1));
  fs.writeFileSync(`${its}.es.srt`, srt(2));
  fs.mkdirSync(family);
  for (const v of videos) film(ff, path.join(family, `${v.title}.mp4`), v);
  const notes = path.join(home, "Notes");
  fs.mkdirSync(notes);
  return {
    folders: [
      [courses, lessons.length],
      [family, videos.length],
    ] as const,
    notes,
  };
};

const filled = (
  data: string,
  proxy: string,
  { folders, notes }: ReturnType<typeof makeFolders>,
  ffmpeg: string | undefined,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const call = (method: string, payload: unknown) =>
          c.call(method as never, payload as never) as Effect.Effect<Obj, Error>;
        const edit = (batch: ReadonlyArray<Obj>) =>
          Effect.flatMap(call("edit", { batch }), (r) =>
            (r["results"] as ReadonlyArray<Obj>).every((q) => q["outcome"] !== "refused")
              ? Effect.succeed(r)
              : Effect.fail(new Error(`refused: ${JSON.stringify(r)}`)),
          );
        const setting = (key: string, value: unknown) => ({
          ref: { _tag: "setting", key },
          patch: { value },
        });
        yield* edit([
          setting("route", { _tag: "proxy", url: proxy }),
          setting("notes_folder", notes),
          ...(ffmpeg === undefined ? [] : [setting("tools.ffmpeg", ffmpeg)]),
          { ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Videos" } } },
        ]);
        // Plain files, each where its library type puts it: films, and an album.
        for (const [url, libraryType] of [
          ...readme.done.slice(0, 3).map(({ id }) => [fixture.link(id), "films"] as const),
          [fixture.listLink(libraryLists[1].id), "music"] as const,
        ]) {
          const added = yield* call("add", {
            profile: "builtin.everything",
            inputs: [{ _tag: "link", url }],
            choices: { libraryType },
          });
          yield* call("wait", { ref: added["tasks"][0]["ref"] });
        }
        const watch: Context["watch"] = (payload) =>
          c.watch(payload).pipe(Stream.map((e) => e as Obj));
        for (const [folder, count] of folders) {
          yield* edit([{ ref: { _tag: "own_folder" }, patch: { path: folder } }]);
          const added = (yield* call("find", { of: { _tag: "own_folder", where: {} } }))[
            "records"
          ] as ReadonlyArray<Obj>;
          // Its subtitles are read last, behind the sync.
          yield* until(
            { watch } as Context,
            added.find((f) => f["path"] === folder)!["ref"],
            (f) => f["files"] === count && f["toRead"] === 0 && f["subtitlesToRead"] === 0,
          );
        }
        const named = (title: string) =>
          Effect.flatMap(
            call("find", { of: { _tag: "item", where: { fileFrom: ["own"], text: title } } }),
            ({ records }) => {
              const one = (records as ReadonlyArray<Obj>).find((i) => i["found"]?.length > 0);
              return one === undefined
                ? Effect.fail(new Error(`The Library has no ${title}`))
                : Effect.succeed(one);
            },
          );
        // What was watched: all before the lesson, and the lesson and one video in part.
        const before = lessons.map((l) => l.title);
        for (const title of before.slice(0, before.indexOf(lesson.title)))
          yield* edit([{ ref: (yield* named(title))["ref"], patch: { played: true } }]);
        const left = (i: Obj, at: number) => ({ ref: i["found"][0]["ref"], patch: { leftAt: at } });
        yield* edit([left(yield* named(videos[1]!.title), 760_000)]);
        const its = yield* named(lesson.title);
        yield* edit([left(its, lesson.at * 1000)]);
      }),
    ),
  );

/** Builds the core in `folder`; answers its data folder, and what stops it and its site. */
export const openLibrary = async (
  folder: string,
): Promise<{ readonly data: string; readonly stop: () => Promise<void> }> => {
  const ff = await ffmpegIn(folder);
  const data = path.join(folder, "data");
  const home = path.join(folder, "home");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const made = makeFolders(ff, home);
  const { items, options } = catalog();
  const site = await fixture.start(items, {
    ...options,
    ...(ff.cache === undefined ? {} : { tools: ff.cache }),
  });
  const stop = async () => {
    // The site runs in this process, which it would keep from ending.
    try {
      await endScenario(folder);
    } finally {
      await site.close();
    }
  };
  try {
    const started = await startDaemon(
      data,
      ["--no-tool-search", ...(ff.cache === undefined ? [] : ["--tools", ff.cache]), ...intake],
      undefined,
      { ARROXY_TERMS: "understood" },
    );
    if (started._tag !== "ready")
      throw new Error(`The core didn't start: ${JSON.stringify(started)}`);
    await filled(data, site.proxy, made, ff.cache === undefined ? ff.file : undefined);
    await Effect.runPromise(finishFirstStart(data));
    return { data, stop };
  } catch (e) {
    await stop();
    throw e;
  }
};
