// What each feature's loop shows, as a script: `play` says what stands on the
// stage (Stage.tsx) at a moment of it.
//
// The app changes often, and a loop has to go on showing it as it is:
// - What a script opens is the app's own: its menus and popovers draw
//   themselves on the stage (components/drawn-popups.tsx), and its panes are
//   the app's, fed made-up records (panes.tsx), so a changed one shows here
//   with nothing to do.
// - The records are checked against the contract's types (demo/made.ts).
// - A script names a control by the words the app's catalog has for it
//   (`Aim`), wherever the app puts it.
// - A test plays every loop and fails, naming the loop and the control, once
//   the app no longer has it where the script goes (test/screens/canDo.test.ts):
//   mend the script then, by doing the job in the app.
// The videos, their makers and what is said in them are the loops' own
// (`canDo.play`).
import type { ReactNode } from "react";
import { Check, Copy, Download, ExternalLink, type LucideIcon, Wand2 } from "lucide-react";
import { lengthText } from "@arroxy/client/length";
import { startTimeTyped } from "@arroxy/client/startTime";
import type { Feature } from "@arroxy/contract/features";
import type { Keys } from "@/commands/keys";
import type { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { KeysPill } from "@/screens/firstStart/Rows";
import type { LibraryPage } from "./LibraryPages";
import { type Art, pictureOf } from "./pictures";

export type X = ReturnType<typeof useText>;

/** Where the app's own menus and popovers are drawn on the stage. */
export const POPUPS = "[data-aim=popups]";

/** One of the loops' downloads. */
export type Thing = {
  readonly id: string;
  readonly link: string;
  readonly title: string;
  readonly by?: string;
  readonly size: number;
  /** ms */
  readonly length?: number;
  readonly art?: Art;
  /** Of a playlist, how many videos it has. */
  readonly videos?: number;
  /** Made from a file that is here, not downloaded. */
  readonly made?: true;
  /** The sort of a file that is no video. */
  readonly sort?: "app" | "disk_image";
};
/** A row in Downloads: how much of it is here, 0 to 1, `done`, or waiting for its hour; `ended`: when, if not just now. */
export type Row = {
  readonly of: Thing;
  readonly at: number | "done" | "waits";
  readonly ended?: string;
  /** Of a playlist, its videos, which its one row stands for. */
  readonly videos?: ReadonlyArray<Row>;
  /** Downloaded in this loop, not before it. */
  readonly runs?: true;
};
/** An item of another app's menu; `opens`: it leads to a menu of its own; `apart`: a line sets it off from the one before. */
export type MenuItem = {
  readonly icon?: LucideIcon | undefined;
  readonly name: string;
  readonly opens?: true;
  readonly apart?: true;
};
/**
 * What the script names on the stage: a place there, by selector, or the
 * control in it that `says` those words, as a person would find it, wherever
 * in the place the app puts it.
 */
export type Aim = string | { readonly in: string; readonly says: string };

export type Frame = {
  /** Another app's window over Arroxy's: its name or address, and what it shows. */
  readonly above?: { readonly name: string; readonly body: ReactNode };
  /** Explore's page, in place of Downloads, which then stands beside it. */
  readonly page?: { readonly address: string; readonly body: ReactNode };
  /** The Library or Transcripts, in place of Downloads. */
  readonly library?: LibraryPage;
  /** What the link box holds, looked up. */
  readonly box?: Thing | undefined;
  /** When the box's download waits to start. */
  readonly starts?: string | undefined;
  /** Several links, looked up together, in the row the bar shows for them. */
  readonly several?: ReadonlyArray<Thing> | undefined;
  /** The profile picked, one Arroxy ships; `1080p` where none is said. */
  readonly profile?: "audio";
  readonly rows?: ReadonlyArray<Row>;
  /** The side pane: what it is, and its own moment of the script. */
  readonly pane?:
    | { readonly shows: "several"; readonly text: string; readonly links: ReadonlyArray<string> }
    | { readonly shows: "pasted"; readonly links: ReadonlyArray<Thing> }
    /** What Choose first… opens, scrolled `to` its top or its part's row, whose timeline is open while there is a `part`. */
    | {
        readonly shows: "choose";
        readonly of: Thing;
        readonly to: "top" | "part";
        readonly part: { readonly from: number; readonly to: number } | undefined;
      }
    | { readonly shows: "extract"; readonly of: Thing; readonly opens: true }
    | {
        readonly shows: "transcript";
        readonly of: Thing;
        readonly opens: true;
        readonly find: string;
      }
    | undefined;
  /** The button whose menu or popover is open, the app's own (components/drawn-popups.tsx). */
  readonly open?: Aim | undefined;
  /** Another app's menu, such as a browser's on a link, under what `under` finds. */
  readonly menu?:
    | { readonly under: Aim; readonly items: ReadonlyArray<MenuItem>; readonly on?: number }
    | undefined;
  /** Whether Sleep when done is on, as its button in Downloads says. */
  readonly sleepsAfter?: boolean;
  /** Seconds left before the computer sleeps, on the bar that says so; 0, it sleeps. */
  readonly sleeps?: number | undefined;
  /** The time of day, over a window that dims for the night. */
  readonly night?: string | undefined;
  /** What the pointer goes to, and whether it presses. */
  readonly aim?: Aim | undefined;
  readonly press?: boolean;
};
export type Scene = {
  /** The loop's length and the moment reduced motion shows, in ms. */
  readonly length: number;
  readonly still: number;
  /** A side pane opens in it, so its window is wide enough for one. */
  readonly beside?: true;
  /** `keys`: the person's own shortcut. */
  readonly play: (t: number, x: X, keys: Keys) => Frame;
};

/** What a loop's pointer can go to that has no words of its own, or that the demonstration marks. */
const aims = {
  paste: "[data-aim=paste]",
  download: "[data-aim=download] button",
  /** The Download's ▾. */
  more: "[data-aim=download] button + button",
  chooseFirst: "[data-aim=choose] button",
  several: "[data-aim=several] button",
  /** The picked item of another app's menu. */
  item: "[data-aim=menu] [data-on]",
  /** The start time's field, under a Download's ▾. */
  time: `${POPUPS} input[type=time]`,
  row: "[data-aim=list] [role=row][data-key]",
  web: "[data-aim=web]",
} as const;
/** The control that says `says` in what stands open, in the side pane, in the list and in the bar over it. */
const inPopup = (says: string): Aim => ({ in: POPUPS, says });
const inPane = (says: string): Aim => ({ in: "[data-aim=pane]", says });
const inList = (says: string): Aim => ({ in: "[data-aim=list]", says });
const inBar = (says: string): Aim => ({ in: "[data-aim=filters]", says });
/** In the Library or Transcripts. */
const inMain = (says: string): Aim => ({ in: "[data-aim=main]", says });

const things = (x: X) => {
  const video = (id: Art, by: string, size: number, length: number): Thing => ({
    id,
    link: `https://video.example/watch/${id}`,
    title: x.t(`canDo.play.${id}`),
    by: x.t(`canDo.play.${by}`),
    size: size * 1e6,
    length: length * 1000,
    art: id,
  });
  return {
    kite: video("kite", "kiteBy", 148, 512),
    bread: video("bread", "breadBy", 212, 754),
    harbour: video("harbour", "harbourBy", 96, 245),
    train: video("train", "harbourBy", 120, 402),
    app: {
      id: "app",
      link: "https://paint.example/paint-studio-setup.exe",
      title: "paint-studio-setup.exe",
      size: 184e6,
      sort: "app",
    },
    disk: {
      id: "disk",
      link: "https://linux.example/linux-desktop.iso",
      title: "linux-desktop.iso",
      size: 5.8e9,
      sort: "disk_image",
    },
  } satisfies Record<string, Thing>;
};

/** The lessons of the loops' course, by their places. */
const lessonsOf = (x: X): ReadonlyArray<Thing> =>
  (["lesson1", "lesson2", "lesson3"] as const).map((id, i) => ({
    id,
    link: "",
    title: x.t(`canDo.play.${id}`),
    size: 60e6,
    length: [184_000, 246_000, 312_000][i]!,
    art: id,
  }));
/** What the loops' one video says, line by line, and when. */
const linesOf = (x: X) => ([1, 2, 3, 4, 5] as const).map((n) => x.t(`canDo.play.line${n}`));
export const lineAt = (n: number) => 4_000 + n * 19_000;

/** When the night's download starts: the time typed in the loop, as the app reads it. */
export const nextTwo = () => startTimeTyped("02:00")!;
/** When it is done, some minutes after it started, the night that has passed. */
const lastTwo = () => {
  const at = new Date();
  at.setHours(2, 24, 0, 0);
  return at.toISOString();
};
/** Whether `t` is in a stretch of the loop. */
const during = (t: number, from: number, to: number) => t >= from && t < to;
/** 0 to 1 between two moments of the loop. */
const share = (t: number, from: number, to: number) =>
  Math.min(1, Math.max(0, (t - from) / (to - from)));
/** A row that comes at `from` and is done at `to`. */
const runs = (t: number, of: Thing, from: number, to: number): ReadonlyArray<Row> =>
  t < from ? [] : [{ of, at: t >= to ? "done" : Math.max(0.02, share(t, from, to)), runs: true }];

const Bubble = ({ mine = false, children }: { mine?: boolean; children: ReactNode }) => (
  <span
    className={cn(
      "max-w-[80%] rounded-2xl px-3 py-1.5",
      mine ? "self-end bg-primary text-primary-foreground" : "self-start bg-muted",
    )}
  >
    {children}
  </span>
);

const says = (x: X, code: string) => x.code("action", { code, message: code });
/** A pane's main button that downloads one. */
const download = (x: X) => inPane(x.t("question.download"));

export const scenes: Record<Feature, Scene> = {
  file: {
    length: 10_000,
    still: 9500,
    play: (t, x) => {
      const { app } = things(x);
      return {
        above: {
          name: "paint.example",
          body: (
            <div className="flex h-28 items-center gap-4 px-5">
              <span className="grid size-14 place-items-center rounded-xl bg-primary/15">
                <Wand2 className="size-7 text-primary" />
              </span>
              <span className="flex flex-col items-start gap-1.5">
                <span className="font-semibold">Paint Studio</span>
                <span
                  data-aim="web"
                  className="rounded-md bg-foreground/80 px-3 py-1 text-xs font-medium text-background"
                >
                  {x.code("action", { code: "download", message: "Download" })}
                </span>
              </span>
            </div>
          ),
        },
        menu: during(t, 1200, 2800)
          ? {
              under: aims.web,
              items: [
                { icon: ExternalLink, name: x.t("canDo.play.openLink") },
                { icon: Copy, name: x.t("explore.view.copyLink") },
              ],
              ...(t > 1900 ? { on: 1 } : {}),
            }
          : undefined,
        box: during(t, 3800, 5500) ? app : undefined,
        aim:
          t < 1900
            ? aims.web
            : t < 2800
              ? aims.item
              : t < 3900
                ? aims.paste
                : t < 5600
                  ? aims.download
                  : undefined,
        press:
          during(t, 1000, 1200) ||
          during(t, 2500, 2800) ||
          during(t, 3500, 3800) ||
          during(t, 5200, 5500),
        rows: runs(t, app, 5500, 8300),
      };
    },
  },
  playlist: {
    length: 9500,
    still: 2500,
    play: (t, x) => {
      const { kite, bread, harbour, train } = things(x);
      const list = {
        ...harbour,
        id: "playlist",
        link: "https://video.example/playlist/evening",
        title: x.t("canDo.play.playlist"),
        videos: 4,
        size: [harbour, train, bread, kite].reduce((all, v) => all + v.size, 0),
      };
      return {
        box: during(t, 1000, 3400) ? list : undefined,
        aim: t < 1300 ? aims.paste : t < 3600 ? aims.download : undefined,
        press: during(t, 700, 1000) || during(t, 3100, 3400),
        rows:
          t < 3400
            ? []
            : [
                {
                  of: list,
                  at: t < 8500 ? share(t, 3400, 8500) : "done",
                  runs: true,
                  videos: [
                    ...runs(t, harbour, 3400, 5000),
                    ...runs(t, train, 3400, 6200),
                    ...runs(t, bread, 3400, 7400),
                    ...runs(t, kite, 3400, 8500),
                  ],
                },
              ],
      };
    },
  },
  several_links: {
    length: 12_500,
    still: 6200,
    beside: true,
    play: (t, x) => {
      const { kite, bread, train, harbour } = things(x);
      const all = [kite, bread, train, harbour];
      const pasted = all.slice(0, Math.floor(share(t, 2100, 3100) * 4.01)).map((v) => v.link);
      return {
        aim:
          t < 1700
            ? aims.several
            : during(t, 3400, 4700)
              ? inPane(x.t("several.lookUp", { count: all.length }))
              : during(t, 5200, 7900)
                ? inPane(x.t("add.download", { count: all.length, changes: 0 }))
                : undefined,
        press: during(t, 1300, 1600) || during(t, 4400, 4700) || during(t, 7600, 7900),
        pane: during(t, 1600, 4700)
          ? { shows: "several", text: pasted.join("\n"), links: all.map((v) => v.link) }
          : during(t, 4700, 7900)
            ? { shows: "pasted", links: all }
            : undefined,
        several: during(t, 4700, 7900) ? all : undefined,
        rows: [
          ...runs(t, kite, 7900, 9900),
          ...runs(t, bread, 8000, 10_600),
          ...runs(t, train, 8100, 11_100),
          ...runs(t, harbour, 8200, 11_600),
        ],
      };
    },
  },
  explore: {
    length: 9000,
    still: 2900,
    beside: true,
    play: (t, x) => {
      const { kite, bread, harbour, train } = things(x);
      return {
        page: {
          address: "https://video.example/channel/slow-sky-films",
          body: (
            <div className="grid grid-cols-2 gap-3 p-4">
              {[harbour, train, bread, kite].map((v) => (
                <span
                  key={v.id}
                  className="flex min-w-0 flex-col gap-1"
                  {...(v === train ? { "data-aim": "web" } : {})}
                >
                  <img
                    src={pictureOf(v.id)}
                    alt=""
                    className="aspect-video w-full rounded-md object-cover"
                  />
                  <span className="truncate text-xs">
                    <bdi>{v.title}</bdi>
                  </span>
                </span>
              ))}
            </div>
          ),
        },
        menu: during(t, 1500, 3500)
          ? {
              under: aims.web,
              items: [
                {
                  icon: Download,
                  name: x.code("action", { code: "download", message: "Download" }),
                },
                { name: x.t("code.shell.explore.downloadWith"), opens: true },
                { icon: Copy, name: x.t("code.shell.explore.copyLink"), apart: true },
              ],
              ...(t > 2300 ? { on: 0 } : {}),
            }
          : undefined,
        aim: t < 2300 ? aims.web : t < 3600 ? aims.item : undefined,
        press: during(t, 1300, 1500) || during(t, 3200, 3500),
        rows: runs(t, train, 3500, 7300),
      };
    },
  },
  extension: {
    length: 9000,
    still: 2600,
    play: (t, x) => {
      const { bread } = things(x);
      const here = share(t, 2600, 6800);
      return {
        above: {
          name: "video.example",
          body: (
            <div className="flex h-36 items-center gap-4 px-5">
              <span className="relative shrink-0">
                <img
                  src={pictureOf(bread.id)}
                  alt=""
                  className="aspect-video h-28 rounded-md object-cover"
                />
                {/* The extension's own button, in its own colours (packages/extension/src/frame/button.css). */}
                <span
                  data-aim="web"
                  className="absolute end-2 top-2 flex h-7 items-center gap-1.5 rounded-full bg-[#2a55cf] px-2.5 text-xs font-semibold text-white shadow-md ring-1 ring-white/20"
                >
                  {t < 6800 ? <Download className="size-3.5" /> : <Check className="size-3.5" />}
                  {t < 2600
                    ? x.code("action", { code: "download", message: "Download" })
                    : t < 6800
                      ? x.percent(here)
                      : x.code("action", { code: "open", message: "Open" })}
                </span>
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold">
                  <bdi>{bread.title}</bdi>
                </span>
                <span className="text-xs text-muted-foreground">
                  <bdi>{bread.by}</bdi>
                </span>
              </span>
            </div>
          ),
        },
        aim: t < 3600 ? aims.web : undefined,
        press: during(t, 2200, 2600),
        rows: runs(t, bread, 2600, 6800),
      };
    },
  },
  shortcut: {
    length: 8500,
    still: 3200,
    play: (t, x, keys) => {
      const { kite } = things(x);
      return {
        above: {
          name: "chat.example",
          body: (
            <div className="relative flex h-28 flex-col justify-center gap-2 px-5 text-sm">
              <Bubble>{x.t("canDo.play.chat")}</Bubble>
              <span
                dir="ltr"
                className={cn(
                  "self-start rounded-2xl bg-muted px-3 py-1.5",
                  during(t, 700, 3700) && "bg-primary text-primary-foreground",
                )}
              >
                {kite.link}
              </span>
              <span className="absolute end-8 top-1/2 -translate-y-1/2 scale-150">
                {during(t, 1200, 2300) ? (
                  <KeysPill keys="Mod+C" />
                ) : during(t, 2700, 3900) ? (
                  <KeysPill keys={keys} />
                ) : null}
              </span>
            </div>
          ),
        },
        rows: runs(t, kite, 3700, 7100),
      };
    },
  },
  agent: {
    length: 9500,
    still: 9000,
    play: (t, x) => {
      const { harbour, train, bread } = things(x);
      return {
        above: {
          name: x.t("canDo.play.agent"),
          body: (
            <div className="flex h-28 flex-col justify-center gap-2 px-5 text-sm">
              {t > 600 ? <Bubble mine>{x.t("canDo.play.ask")}</Bubble> : null}
              {t > 1900 ? (
                <Bubble>{x.t(t < 8100 ? "canDo.play.answer" : "canDo.play.answered")}</Bubble>
              ) : null}
            </div>
          ),
        },
        rows: [
          ...runs(t, harbour, 2600, 5600),
          ...runs(t, train, 2900, 6600),
          ...runs(t, bread, 3200, 8000),
        ],
      };
    },
  },
  sound: {
    length: 8500,
    still: 2200,
    play: (t, x) => {
      const { train } = things(x);
      return {
        box: t < 4500 ? train : undefined,
        ...(during(t, 1700, 4500) ? { profile: "audio" as const } : {}),
        aim:
          t < 2200
            ? { in: "[data-add-bar]", says: x.t("code.value.BuiltInCode.audio") }
            : during(t, 2500, 4500)
              ? aims.download
              : undefined,
        press: during(t, 1400, 1700) || during(t, 4200, 4500),
        rows: runs(t, { ...train, size: 9.4e6 }, 4500, 6800),
      };
    },
  },
  part: {
    length: 14_500,
    still: 9000,
    beside: true,
    play: (t, x) => {
      const { kite } = things(x);
      const whole = kite.length!;
      const second = (ms: number) => Math.round(ms / 1000) * 1000;
      const sent = 10_400;
      return {
        box: t < sent ? kite : undefined,
        aim:
          t < 1700
            ? aims.chooseFirst
            : during(t, 3000, 4900)
              ? inPane(x.t("question.section.pick"))
              : during(t, 5200, 7000)
                ? "[data-aim=pane] [data-edge=from]"
                : during(t, 7000, 8700)
                  ? "[data-aim=pane] [data-edge=to]"
                  : during(t, 8700, sent)
                    ? download(x)
                    : undefined,
        press:
          during(t, 1200, 1500) ||
          during(t, 4400, 4700) ||
          during(t, 5900, 8500) ||
          during(t, sent - 300, sent),
        pane: during(t, 1500, sent)
          ? {
              shows: "choose",
              of: kite,
              to: t < 2900 ? "top" : "part",
              part:
                t < 4700
                  ? undefined
                  : {
                      from: second(whole * 0.3 * share(t, 5900, 6900)),
                      to: second(whole * (1 - 0.4 * share(t, 7400, 8500))),
                    },
            }
          : undefined,
        rows: runs(t, { ...kite, size: 44e6, length: 154_000 }, sent, 13_000),
      };
    },
  },
  start_time: {
    length: 10_000,
    still: 5400,
    play: (t, x) => {
      const { disk } = things(x);
      const at = (h: number, m: number) => x.timeOfDay(new Date(2026, 0, 1, h, m).toISOString());
      return {
        box: t < 4200 ? disk : undefined,
        starts: during(t, 2600, 4200) ? nextTwo() : undefined,
        open: during(t, 1500, 3400) ? aims.more : undefined,
        aim: t < 1900 ? aims.more : t < 3200 ? aims.time : t < 4300 ? aims.download : undefined,
        press: during(t, 1200, 1500) || during(t, 2400, 2700) || during(t, 3900, 4200),
        night: during(t, 5000, 9200) ? at(t < 6200 ? 23 : 2, t < 6200 ? 40 : 0) : undefined,
        rows:
          t < 4200
            ? []
            : t < 6200
              ? [{ of: disk, at: "waits" }]
              : runs(t, disk, 6200, 9200).map((row) => ({ ...row, ended: lastTwo() })),
      };
    },
  },
  sleep: {
    length: 9000,
    still: 2200,
    play: (t, x) => {
      const { bread, train } = things(x);
      const more = inBar(x.t("queue.more"));
      return {
        open: during(t, 1300, 2700) ? more : undefined,
        aim: t < 1700 ? more : t < 2800 ? inPopup(says(x, "sleep_when_done")) : undefined,
        press: during(t, 1000, 1300) || during(t, 2400, 2700),
        sleepsAfter: t > 2700,
        sleeps: t < 5200 ? undefined : t < 7200 ? Math.ceil((7200 - t) / 200) : 0,
        rows: [...runs(t, bread, -1500, 4000), ...runs(t, train, -900, 5100)],
      };
    },
  },
  transcript: {
    length: 9500,
    still: 9000,
    beside: true,
    play: (t, x) => {
      const { bread, kite } = things(x);
      const word = x.t("canDo.play.word");
      return {
        rows: [
          { of: bread, at: "done" },
          { of: kite, at: "done" },
        ],
        aim: t < 1600 ? aims.row : during(t, 2400, 3400) ? "[data-aim=pane] input" : undefined,
        press: during(t, 1200, 1500) || during(t, 3000, 3200),
        pane:
          t > 1500
            ? {
                shows: "transcript",
                of: bread,
                opens: true,
                find: [...word]
                  .slice(0, Math.floor(share(t, 3400, 4600) * (word.length + 0.01)))
                  .join(""),
              }
            : undefined,
      };
    },
  },
  change: {
    length: 12_000,
    still: 2800,
    beside: true,
    play: (t, x) => {
      const { harbour, kite } = things(x);
      const ofRow = inList(x.t("queue.moreFor", { title: harbour.title }));
      return {
        rows: [
          ...runs(t, { ...harbour, id: "copy", size: 9.2e6, made: true }, 7000, 9600),
          { of: harbour, at: "done" },
          { of: kite, at: "done" },
        ],
        open: during(t, 1500, 4000) ? ofRow : undefined,
        pane: during(t, 4000, 7000) ? { shows: "extract", of: harbour, opens: true } : undefined,
        aim:
          t < 2300
            ? ofRow
            : t < 4100
              ? inPopup(says(x, "extract_audio"))
              : during(t, 5200, 7000)
                ? inPane(x.t("actionPane.makeCopy"))
                : undefined,
        press: during(t, 1200, 1500) || during(t, 3700, 4000) || during(t, 6700, 7000),
      };
    },
  },
  own_folder: {
    length: 10_500,
    still: 8000,
    beside: true,
    play: (t, x) => {
      const { bread, train, kite, harbour } = things(x);
      const name = x.t("canDo.play.folder");
      const read = t > 6200;
      return {
        library: {
          shows: "library",
          things: read ? [kite, harbour, bread, train] : [bread, train],
          picks: during(t, 1700, 3900) ? name : undefined,
          folders: t >= 3900,
          folder: t < 3900 ? undefined : { name, files: read ? 2 : 0, reads: !read, course: false },
        },
        aim: t < 2000 ? inMain(x.t("library.folders.add")) : t < 4000 ? aims.web : undefined,
        press: during(t, 1400, 1700) || during(t, 3600, 3900),
      };
    },
  },
  course: {
    length: 13_500,
    still: 1800,
    beside: true,
    play: (t, x) => {
      const lessons = lessonsOf(x);
      const name = x.t("canDo.play.course");
      const is = t > 2400;
      if (t < 4700)
        return {
          library: {
            shows: "library",
            things: is ? [{ ...lessons[0]!, title: name }] : lessons,
            course: is ? name : undefined,
            folders: true,
            folder: { name, files: 3, reads: false, course: is },
          },
          aim: is
            ? inMain(x.t("library.folders.openCourseName", { name }))
            : inMain(x.t("library.folders.makeCourse")),
          press: during(t, 2100, 2400) || during(t, 4400, 4700),
        };
      const second = t >= 9500;
      return {
        library: {
          shows: "course",
          name,
          lessons,
          ...(t < 6500
            ? {}
            : {
                plays: second
                  ? { at: 1, far: 0.5 * share(t, 9500, 13_500) }
                  : { at: 0, far: share(t, 6500, 9300) },
              }),
        },
        aim: t < 6600 ? inMain(x.t("playing.play")) : undefined,
        press: during(t, 6200, 6500),
      };
    },
  },
  note: {
    length: 11_000,
    still: 5200,
    beside: true,
    play: (t, x) => {
      const words = [...x.t("canDo.play.noteText")];
      const saved = t >= 7000;
      const waits = during(t, 2200, 7000);
      const far = (ms: number) => 0.3 + 0.03 * share(ms, 0, 2200);
      return {
        library: {
          shows: "course",
          name: x.t("canDo.play.course"),
          lessons: lessonsOf(x),
          plays: {
            at: 1,
            far: saved ? 0.33 + 0.05 * share(t, 7000, 11_000) : far(Math.min(t, 2200)),
            paused: waits,
          },
          note:
            t < 2200
              ? undefined
              : {
                  text: words
                    .slice(0, Math.floor(share(t, 2900, 5000) * (words.length + 0.01)))
                    .join(""),
                  saved,
                  at: 0.33,
                },
        },
        aim:
          t < 2300
            ? inMain(x.t("playing.note"))
            : during(t, 5500, 7000)
              ? inMain(x.t("playing.noteSave"))
              : undefined,
        press: during(t, 1900, 2200) || during(t, 6700, 7000),
      };
    },
  },
  said: {
    length: 11_000,
    still: 4500,
    beside: true,
    play: (t, x) => {
      const { bread } = things(x);
      const word = x.t("canDo.play.word");
      const lines = linesOf(x);
      const at = 3;
      const says = [1, at].map((n) => ({ at: lineAt(n), text: lines[n]! }));
      return {
        library: {
          shows: "transcripts",
          typed: [...word]
            .slice(0, Math.floor(share(t, 1400, 2500) * (word.length + 0.01)))
            .join(""),
          found: t < 3000 ? [] : [{ of: bread, lines: says }],
          ...(t < 6000 ? {} : { open: { of: bread, lines, at: t < 9000 ? at : at + 1 } }),
        },
        aim:
          t < 1500
            ? "[data-aim=search]"
            : during(t, 3600, 6000)
              ? inMain(`${lengthText(lineAt(at))}${lines[at]}`)
              : undefined,
        press: during(t, 1100, 1300) || during(t, 5700, 6000),
      };
    },
  },
};
