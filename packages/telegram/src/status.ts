// What isn't finished, and the one pause of all downloads, in the chat.

import { Effect } from "effect";
import { inOrder, momentary, statusOf, statusText, type Task, waitOf } from "@arroxy/client/status";
import type { Said } from "./api.ts";
import { dataOf, inRows } from "./buttons.ts";
import { shortNameOf } from "./card.ts";
import { menuOf } from "./menu.ts";
import { cut, lines, strong } from "./words.ts";
import type { Session, Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
const queue = { _tag: "queue" };
// The most downloads a message names.
const NAMED = 10;
// The most of them with a button, and the longest label two of which stand side by side.
const BUTTONS = 8;
const LABEL = 22;

/** Whether all downloads are paused. */
export const pausedNow = (session: Session): Effect.Effect<boolean> =>
  Effect.map(
    Effect.orDie(session.call("get", { ref: queue, fields: ["want"] })),
    (r) => (r as { readonly fields: Obj }).fields["want"] === "paused",
  );

// What isn't finished, in the order it is listed.
const groups = ["needs_you", "downloading", "paused", "tries_again", "in_line"] as const;
type Group = (typeof groups)[number];
const sections = ["needsYou", "downloading", "paused", "inLine"] as const;
const groupOf = (t: Task, section: (typeof sections)[number]): Group => {
  if (section !== "inLine")
    return section === "needsYou" ? "needs_you" : section === "paused" ? "paused" : "downloading";
  const wait = waitOf(t);
  return wait?._tag === "held" && !momentary(wait.hold) && !inOrder(wait.hold)
    ? "tries_again"
    : "in_line";
};

/**
 * `/status`: every download the person wants to hear of that isn't finished, what needs them first,
 * each with a button that brings its message anew, and how many more there are.
 */
export const statusMessage = (session: Session, w: Wording): Effect.Effect<Said, unknown> =>
  Effect.gen(function* () {
    const { say } = w;
    const x = w.words();
    const paused = yield* pausedNow(session);
    const bot = (yield* session.call("get", {
      ref: { _tag: "telegram_bot" },
      fields: ["about"],
    })) as unknown as { readonly fields: { readonly about: string } };
    const sent = { client: ["telegram"] };
    const page = (section: string, which: Obj, limit: number) =>
      Effect.map(
        session.call("find", {
          of: { _tag: "task", where: { section: [section], ...which } },
          page: { limit },
        }),
        (p) => p as unknown as { readonly records: ReadonlyArray<Task>; readonly total?: number },
      );
    const count = (p: { readonly records: ReadonlyArray<Task>; readonly total?: number }) =>
      p.total ?? p.records.length;
    const shown = bot.fields.about === "all" ? {} : sent;
    const pages = yield* Effect.forEach(sections, (section) =>
      Effect.map(page(section, shown, NAMED), (p) => ({ section, ...p, count: count(p) })),
    );
    const others =
      bot.fields.about === "all"
        ? 0
        : (yield* Effect.forEach(sections, (section) => page(section, {}, 1))).reduce(
            (n, p, i) => n + count(p) - pages[i]!.count,
            0,
          );
    const all = pages
      .flatMap(({ section, records }) => records.map((t) => ({ t, group: groupOf(t, section) })))
      .sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
    const named = all.slice(0, NAMED);
    const more = pages.reduce((n, p) => n + p.count, 0) - named.length;
    const line = (t: Task, group: Group) => {
      const status = statusOf(t);
      const name = strong(shortNameOf(t)).text;
      // Its heading says all there is to say.
      if (group === "paused" && status.ratio === undefined) return { text: `• ${name}` };
      return {
        text: say("entry", {
          name,
          // How far it is, without its speed, which is over once it is read.
          how:
            status.ratio !== undefined && status.key.startsWith("status.fetching")
              ? x.percent(status.ratio)
              : statusText(x, status),
        }).text,
      };
    };
    const said = lines(
      paused ? say("paused_now") : undefined,
      named.length === 0 ? say("nothing_sent") : undefined,
      ...groups.flatMap((group) => {
        const its = named.filter((n) => n.group === group);
        return its.length === 0
          ? []
          : [strong(say(`groups.${group}`).text), ...its.map(({ t }) => line(t, group))];
      }),
      more > 0 ? say("more", { count: more }) : undefined,
      others > 0 ? say("others", { count: others }) : undefined,
    );
    // A message has buttons of its own or the menu's.
    return named.length === 0
      ? { ...said, menu: menuOf(w, paused) }
      : {
          ...said,
          buttons: inRows(
            named.slice(0, BUTTONS).map(({ t }) => ({
              label: cut(shortNameOf(t), LABEL),
              data: dataOf("show", t.ref.id),
            })),
            2,
          ),
        };
  });

/** Pauses or resumes all downloads, and says so. */
export const pauseMessage = (
  session: Session,
  w: Wording,
  want: "pause" | "resume",
): Effect.Effect<Said, unknown> =>
  Effect.as(
    session.call("edit", {
      batch: [{ ref: queue, patch: { want: want === "pause" ? "paused" : "go" } }],
    }),
    {
      ...w.say(want === "pause" ? "paused_all" : "resumed"),
      menu: menuOf(w, want === "pause"),
    },
  );
