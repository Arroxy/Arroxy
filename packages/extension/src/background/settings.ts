// What the person chose, kept on the disk; nothing chosen in a private
// window comes here (session.ts).  What the choices mean is read here too, by
// our pages as by the background.

import { type Browser, isChromium, type Permissions } from "../browser.ts";
import type { Off } from "../channel.ts";
import type { BigFiles, Question, Settings } from "../kinds.ts";

/**
 * From which size a file counts as big until the person says otherwise, in
 * bytes: under it a browser is done in seconds, about what handing it over takes.
 */
const BIG = 50_000_000;
/** What holds until the person chooses: no button, and once there is one, only where one points. */
export const unset: Settings = {
  where: "off",
  sites: [],
  hidden: [],
  show: "point",
  answered: [],
  recent: [],
  big: { on: false, from: BIG, not: [] },
};
/** The browser's permission for every site, and for one. */
export const EVERY = ["*://*/*"];
export const originsOf = (site: string): ReadonlyArray<string> => [`*://*.${site}/*`];

/** What the browser has to allow before the cookies of `domains` may go to Arroxy. */
export const cookiesNeed = (
  b: Pick<Browser, "runtime">,
  domains: ReadonlyArray<string>,
): Permissions => ({
  permissions: ["cookies"],
  origins: domains.flatMap(originsOf),
  // Mozilla counts what goes to Arroxy on this computer as leaving the browser.
  ...(isChromium(b) ? {} : { data_collection: ["authenticationInfo"] }),
});
/** And before its own downloads may be taken over. */
export const downloadsOf = (b: Pick<Browser, "runtime">): Permissions => ({
  permissions: ["downloads"],
  ...(isChromium(b) ? {} : { data_collection: ["websiteActivity"] }),
});

/** A host as the settings name it. */
export const siteOf = (host: string): string => host.replace(/^www\./, "");
/** Whether `host` is one of `sites`, or lies under one. */
export const isIn = (sites: ReadonlyArray<string>, host: string): boolean => {
  const site = siteOf(host);
  return sites.some((s) => site === s || site.endsWith(`.${s}`));
};
/** Whether the button may stand at `host`. */
export const standsAt = (s: Settings, host: string): boolean =>
  (s.where === "all" || (s.where === "picked" && isIn(s.sites, host))) && !isIn(s.hidden, host);

const QUESTIONS = ["where", "show", "big"] as const;
/** The first page's questions that still want an answer, in its order: with no button, when it shows is no question. */
export const questionsLeft = (s: Settings): ReadonlyArray<Question> =>
  QUESTIONS.filter(
    (q) =>
      !s.answered.includes(q) &&
      !(q === "show" && s.where === "off" && s.answered.includes("where")),
  );
/** `s` with what was chosen; choosing what a question asks answers it, wherever it is chosen. */
export const chosen = (s: Settings, p: Partial<Settings>): Settings => {
  const answers = QUESTIONS.filter((q) => p[q] !== undefined);
  return { ...s, ...p, answered: [...new Set([...s.answered, ...answers])] };
};

const bigOf = (x: unknown): BigFiles => {
  const k = (typeof x === "object" && x !== null ? x : {}) as { readonly [name: string]: unknown };
  const from = k["from"];
  return {
    on: k["on"] === true,
    from: typeof from === "number" && Number.isFinite(from) && from >= 0 ? from : BIG,
    not: texts(k["not"]),
  };
};
const texts = (x: unknown): ReadonlyArray<string> =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
/** The settings in what was kept, which an older or a newer extension may have written. */
export const readSettings = (kept: unknown): Settings => {
  const k = (typeof kept === "object" && kept !== null ? kept : {}) as {
    readonly [name: string]: unknown;
  };
  return {
    where: k["where"] === "all" || k["where"] === "picked" ? k["where"] : "off",
    sites: texts(k["sites"]),
    hidden: texts(k["hidden"]),
    show: k["show"] === "always" ? "always" : "point",
    answered: texts(k["answered"]).filter((q) => q === "where" || q === "show" || q === "big"),
    recent: texts(k["recent"]),
    big: bigOf(k["big"]),
  };
};

export const openSettings = (area: Browser["storage"]["local"]) => {
  let now = unset;
  let isOff = false;
  return {
    ready: Promise.all([area.get("settings"), area.get("off")]).then(
      ([kept, off]) => {
        now = readSettings(kept["settings"]);
        isOff = off["off"] === true;
      },
      () => {},
    ),
    /** Arroxy's last word of whether browsers may reach it, no choice made here (channel.ts, `Off`). */
    off: {
      get: () => isOff,
      set: (off: boolean) => {
        if (off === isOff) return;
        isOff = off;
        void area.set({ off }).catch(() => {});
      },
    } satisfies Off,
    get: (): Settings => now,
    set: (p: Partial<Settings>) => {
      now = { ...now, ...p };
      void area.set({ settings: now }).catch(() => {});
    },
  };
};
export type KeptSettings = ReturnType<typeof openSettings>;
