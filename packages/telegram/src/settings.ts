// How the bot works for the person, set in the chat: the same settings as
// on Arroxy's Telegram page, in the same words.  Each pane stands in one
// message, drawn from the records as they are, and a button says where to go
// or what to set, never to turn something around, so a press that comes twice
// changes nothing.

import { Effect } from "effect";
import {
  botAnswer,
  botAnswered,
  type BotQuestion,
  botQuestionNames,
  botQuestions,
  botSays,
  type BotSettings,
  hourText,
} from "@arroxy/client/telegram";
import { kindLines, lineSettings } from "@arroxy/contract/values";
import type { Said } from "./api.ts";
import { type Button, dataOf, inRows, type Rows, shortOf, ticked } from "./buttons.ts";
import { everyRecord } from "./pages.ts";
import { pickerRows, profileOf, readPickGroups } from "./profiles.ts";
import { lines, strong, type Text } from "./words.ts";
import type { Session, Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
const icons: { readonly [k in BotQuestion | "profile"]: string } = {
  profile: "🎬",
  asksFirst: "✋",
  about: "🔔",
  progress: "🧹",
  night: "🌙",
};
const isAsk = (k: string | undefined): k is BotQuestion =>
  k !== undefined && Object.hasOwn(botQuestions, k);

/** The first word of these messages' buttons: `/settings`, and `/profile`, which opens one pane and has no way back to the rest. */
export const roots = ["set", "prof"] as const;
export type Root = (typeof roots)[number];

const bot = { _tag: "telegram_bot" };

/**
 * One message of `/settings` or `/profile`, as it reads after `at`, the rest of a
 * pressed button's data, was done; with none, as it opens.  Undefined where
 * the button asks for nothing there is.
 */
export const settingsMessage = (
  session: Session,
  device: string,
  w: Wording,
  root: Root,
  at: ReadonlyArray<string>,
): Effect.Effect<Said | undefined, unknown> =>
  Effect.gen(function* () {
    const { say } = w;
    const me = { _tag: "device", id: device };
    const go = (...to: ReadonlyArray<string | number>) => dataOf(root, ...to);
    const write = (ref: Obj, patch: Obj) => session.call("edit", { batch: [{ ref, patch }] });
    const back = (to: string): Button => ({ label: say("back").text, data: go(to) });
    const said = (rows: Rows, ...texts: ReadonlyArray<Text | undefined>): Said => ({
      ...lines(...texts),
      buttons: rows,
    });
    const title = (k: keyof typeof icons, name: string): Text => ({
      text: `${icons[k]} ${strong(name).text}`,
    });
    const settings = Effect.map(
      session.call("get", { ref: bot, fields: [...botQuestionNames] }),
      (r) => (r as { readonly fields: unknown }).fields as BotSettings,
    );
    const hour = (h: number) => hourText(w.t.lang ?? "en", h);
    const own = Effect.map(
      session.call("get", { ref: me }),
      (r) => ((r as Obj)["spec"] ?? {}) as { activeProfile?: string; oneProfile?: boolean },
    );

    // `before`: what the rest got until a moment ago.
    const profilePane = (before: string | undefined) =>
      Effect.gen(function* () {
        const { activeProfile = "", oneProfile = false } = yield* own;
        const name = (key: string) => w.name.profile(key);
        const rows = (label: string, ...more: Rows): Rows => [
          [{ label, data: go("pick") }],
          ...more,
          ...(root === "set" ? [[back("all")]] : []),
        ];
        if (oneProfile)
          return said(
            rows(say("another_profile").text, [
              {
                label: say("by_link_again").text,
                data: before === undefined ? go("by") : go("by", shortOf(before)),
              },
            ]),
            title("profile", say("profile").text),
            say("profile_every", { title: name(activeProfile) }),
          );
        const kinds = yield* Effect.forEach(kindLines, (kind) =>
          Effect.map(
            session.call("get", { ref: { _tag: "setting", key: lineSettings[kind] } }),
            (r) => {
              const { spec, shipped } = r as { spec?: { value?: unknown }; shipped?: unknown };
              return {
                kind,
                ...((spec?.value ?? shipped) as { profile: string; on: boolean }),
              };
            },
          ),
        );
        const sites = (yield* everyRecord(session, { _tag: "site", where: {} })).flatMap((r) => {
          const { profile, off } = (r["spec"] ?? {}) as { profile?: string; off?: boolean };
          return profile === undefined || off === true
            ? []
            : [{ site: String((r["ref"] as Obj)["site"]), profile }];
        });
        const line = (what: string, key: string) => say("profile_line", { what, title: name(key) });
        return said(
          rows(say("one_profile").text, [{ label: say("change_rest").text, data: go("picks") }]),
          title("profile", say("profile").text),
          say("profile_by_link"),
          ...kinds.filter((k) => k.on).map((k) => line(say(`kind_${k.kind}`).text, k.profile)),
          ...sites.slice(0, SITES).map((s) => line(w.name.site(s.site), s.profile)),
          sites.length > SITES ? say("more", { count: sites.length - SITES }) : undefined,
          line(say("everything_else").text, activeProfile),
        );
      });
    const picker = (shown: string | undefined, as: "use" | "rest") =>
      Effect.gen(function* () {
        const groups = yield* Effect.orDie(readPickGroups(session, w.t));
        const { activeProfile, oneProfile = false } = yield* own;
        return said(
          pickerRows(
            groups,
            { shown, now: oneProfile || as === "rest" ? activeProfile : undefined },
            {
              tab: (short) => go(as === "use" ? "pick" : "picks", short),
              use: (short) => go(as, short),
            },
            back("profile"),
            say("all_profiles").text,
          ),
          say(as === "use" ? "which_for_every" : "which_for_rest"),
        );
      });
    const quietly = (night: BotSettings["night"]) =>
      say("night_between", { from: hour(night.from), to: hour(night.to) }).text;
    const all = Effect.gen(function* () {
      const s = yield* settings;
      const { activeProfile = "", oneProfile = false } = yield* own;
      const now = (k: BotQuestion) =>
        k === "night" && s.night.on ? quietly(s.night) : say(`${k}.${botAnswer(s, k)}`).text;
      // A button has less room than a page.
      const row = (k: keyof typeof icons, what: string, value: string): Rows[number] => [
        { label: `${icons[k]} ${say("is", { what, value }).text}`, data: go(k) },
      ];
      return said(
        [
          row(
            "profile",
            say("profile").text,
            oneProfile ? w.name.profile(activeProfile) : say("by_link").text,
          ),
          ...botQuestionNames.map((k) =>
            row(k, say(k === "asksFirst" ? "asksFirst.short" : `${k}.title`).text, now(k)),
          ),
        ],
        say("settings_how"),
      );
    });
    const one = (k: BotQuestion) =>
      Effect.gen(function* () {
        const s = yield* settings;
        const now = botAnswer(s, k);
        return said(
          [
            ...botQuestions[k].map((v) => [
              { label: ticked(v === now, say(`${k}.${v}`).text), data: go(k, v) },
            ]),
            ...(k === "night" && s.night.on
              ? [
                  [
                    { label: say("from", { at: hour(s.night.from) }).text, data: go("from") },
                    { label: say("until", { at: hour(s.night.to) }).text, data: go("to") },
                  ],
                ]
              : []),
            [back("all")],
          ],
          title(k, say(`${k}.title`).text),
          ...[botSays(k)].map((key) => (key === undefined ? undefined : say(key))),
          ...botQuestions[k].map((v) => {
            const key = botSays(k, v);
            return key === undefined
              ? undefined
              : say("option", { name: say(`${k}.${v}`).text, says: say(key).text });
          }),
        );
      });

    const [to = root === "set" ? "all" : "profile", value] = at;
    if (to === "all") return yield* all;
    if (to === "profile") return yield* profilePane(undefined);
    if (to === "pick") return yield* picker(value, "use");
    if (to === "picks") return yield* picker(value, "rest");
    // By the link again: with the profile the rest had before, where the button knows it.
    if (to === "by") {
      const before =
        value === undefined ? undefined : profileOf(yield* readPickGroups(session, w.t), value);
      yield* write(me, {
        oneProfile: false,
        ...(before === undefined ? {} : { activeProfile: before }),
      });
      return yield* profilePane(undefined);
    }
    if (to === "use" || to === "rest") {
      const key = profileOf(yield* readPickGroups(session, w.t), value ?? "");
      if (key === undefined) return undefined;
      const was = yield* own;
      yield* write(me, { activeProfile: key, oneProfile: to === "use" });
      return yield* profilePane(was.oneProfile === true ? undefined : was.activeProfile);
    }
    if (to === "from" || to === "to") {
      const { night } = yield* settings;
      if (value === undefined)
        return said(
          [
            ...inRows(
              Array.from({ length: 24 }, (_, h) => ({
                label: ticked(h === night[to], hour(h)),
                data: go(to, h),
              })),
              4,
            ),
            [back("night")],
          ],
          title("night", say("night.title").text),
          say(to === "from" ? "quiet_from" : "quiet_until"),
        );
      const h = Number(value);
      if (!Number.isInteger(h) || h < 0 || h > 23) return undefined;
      yield* write(bot, { night: { ...night, [to]: h } });
      return yield* one("night");
    }
    if (!isAsk(to)) return undefined;
    if (value === undefined) return yield* one(to);
    if (!(botQuestions[to] as ReadonlyArray<string>).includes(value)) return undefined;
    yield* write(bot, { ...botAnswered(yield* settings, to, value) });
    return yield* to === "night" && value === "on" ? one("night") : all;
  });
// The most sites a message names with their profiles.
const SITES = 10;
