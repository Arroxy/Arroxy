// What an agent changes only with the person's yes: how Arroxy
// connects (`route`), whether usage reports go out (`usage_reports`), whether
// they have read what Arroxy is for (`terms`), limits that
// ask a site for more than now (`other_sites`, a site's `gate`), a download
// tried again as their account though its site is closed to that, and which
// yt-dlp, gallery-dl or FFmpeg of the person's own it runs (`tools.<tool>`),
// for which the core takes that yes only for a copy it found and offers.
// The core skips an agent's change of one without that yes, under a code and
// a patch key of the setting's own (settings.ts, `personSets`), and the yes is
// the person's, never the agent's: the adapter drops one the agent wrote,
// always.  Where the host shows forms it asks them itself; elsewhere the skip
// names the command the person runs.

import { catalogs } from "@arroxy/client/catalogs";
import { termsPlain } from "@arroxy/client/terms";
import { translator } from "@arroxy/client/text";
import { ownToolWords, usageReportsSend } from "@arroxy/contract/values";
import type { Ask, Response } from "./wait.ts";
import { unwrap } from "./untrusted.ts";

type Obj = { readonly [k: string]: unknown };
const GATE = "limits";
const TASK = "try_with_account";
interface Route {
  readonly _tag: string;
  readonly url?: string;
}
interface PersonSetting {
  /** The patch key that is the person's yes, and the code of the skip without it. */
  readonly yes: string;
  readonly skip: string;
  /**
   * Where the yes names the sites it is for: the same as a yes to none, which
   * asks for what the agent's own asked for, and the person's once they gave it
   * to those the skips name.
   */
  readonly bySite?: true;
  /** Whether a change needs that yes, where some need none. */
  readonly needs?: (patch: Obj) => boolean;
  /** Whether that yes would make the change skipped, where it may not. */
  readonly takes?: (params: Obj) => boolean;
  /** What a call of its own is for. */
  readonly doing: string;
  /** The form's question, of the change `patch` makes and what the skip says of it. */
  readonly asks: (patch: Obj, params: Obj) => string;
  readonly title: string;
  readonly answers: (patch: Obj) => readonly [change: string, keep: string];
}

const askedRoute = (to: Route | undefined, account: boolean) =>
  to === undefined
    ? "Go back to how it connected before?"
    : to._tag === "proxy"
      ? `Send everything through the proxy ${to.url}${account ? ", signed in to it with the account the agent gave" : ""}? Whoever runs it sees which sites Arroxy goes to.`
      : to._tag === "direct"
        ? "Connect directly, through no proxy? Sites then see your own address."
        : "Connect the way this computer does? Where it has no proxy set, sites see your own address.";

// It says what goes out in the words the core asks a person with.  Where
// reports go out already, leaving things as they are doesn't stop them, so it
// says what does.
const askedReports = (patch: Obj, params: Obj): string => {
  const asks =
    patch["value"] !== true
      ? `forget your answer about anonymous usage reports. Forget it? Arroxy then ${params["after"] === true ? "sends them until you say no" : "sends none, and asks you again"}.`
      : params["on"] === true
        ? "say yes for you to anonymous usage reports. Allow them? They go out now; you can turn them off in Arroxy's settings."
        : "turn on anonymous usage reports. Allow them?";
  return `An AI agent asks to ${asks} ${usageReportsSend}.`;
};

// The copy is named as the core offers it, never as the agent wrote it.
const tool: PersonSetting = {
  yes: "foundOk",
  skip: "person_sets_tool",
  needs: (patch) => typeof patch["value"] === "string",
  takes: (params) => params["onYes"] === true,
  doing: "choose the person's own tool",
  asks: (_patch, params) => {
    const name = ownToolWords[params["tool"] as keyof typeof ownToolWords];
    return `An AI agent asks Arroxy to use the copy of ${name} at “${String(params["path"])}”, found on this computer, in place of the one it uses now. ${name} is one of the programs Arroxy works with, and it runs with your rights: say yes only if you, or a package manager such as Homebrew or WinGet, put that copy there. Arroxy won't update or test it. You can go back to Arroxy's own in Settings, Updates and tools.`;
  },
  title: "The copy to use",
  answers: () => ["Use this copy", "Don't use it"],
};

// What the change makes of the limits, in words: null gives one, or all, back,
// and so does leaving one out of a `whole` value.
const limitsAsked = (to: Obj | null | undefined, whole: boolean) =>
  to === null || to === undefined
    ? "Arroxy's own again"
    : [
        ...(typeof to["atOnce"] === "number" ? [`${to["atOnce"]} downloads at once`] : []),
        ...(typeof to["pause"] === "number"
          ? [`a pause of ${to["pause"] / 1000} s between links`]
          : []),
        ...(typeof to["hour"] === "number"
          ? [to["hour"] === 0 ? "any number of links an hour" : `${to["hour"]} links an hour`]
          : []),
        ...(["atOnce", "pause", "hour"].some((k) => to[k] === null || (whole && !(k in to)))
          ? ["Arroxy's own for the rest"]
          : []),
      ].join(", ");
const limits: PersonSetting = {
  yes: "limitsOk",
  skip: "limits_unconfirmed",
  doing: "change a site's limits",
  asks: (patch, params) =>
    `An AI agent asks to change ${params["account"] === true ? "your account's limits" : "the limits"} at ${params["site"] === "none" ? "every site Arroxy has none of its own for" : String(params["site"])}: ${"limits" in patch ? limitsAsked(patch["limits"] as Obj | null, false) : limitsAsked(patch["value"] as Obj | null, true)}. That asks the site for more than now, and it ${params["account"] === true ? "may lock your account" : "may refuse sooner"}.`,
  title: "Limits",
  answers: () => ["Change them", "Keep them as they are"],
};

// Why a download added in the browser asks, and whose sign-in it would use, by
// the contract's words for each (codes.ts, `ask_first`).
const becauseWords = {
  elsewhere: "It wasn't added from a page there.",
  private: "It was added in a private window.",
  took_over: "It came from your browser's own downloads.",
  container:
    "It was added in another browser, or in another profile or container of it, than the sign-in is from.",
  unheard: "Your browser didn't say whether you're still signed in there.",
  changed:
    "Your sign-in there changed in your browser since you were asked, so it may be another account.",
};
const sourceWords = {
  explore: "The sign-in is the one you made in Arroxy's Explore.",
  extension: "The sign-in is the one you let Arroxy use from your browser.",
  file: "The sign-in is the one in your cookies file.",
  browser: "The sign-in is the one Arroxy reads from your browser.",
};

const settings: { readonly [key: string]: PersonSetting } = {
  "tools.yt-dlp": tool,
  "tools.gallery-dl": tool,
  "tools.ffmpeg": tool,
  route: {
    yes: "routeOk",
    skip: "route_unconfirmed",
    doing: "change how Arroxy connects",
    asks: (patch, params) =>
      `An AI agent asks to change how Arroxy connects to every site. ${askedRoute(
        params["to"] as Route | undefined,
        String((patch["value"] as Partial<Route> | null | undefined)?.url).includes("@"),
      )}`,
    title: "How Arroxy connects",
    answers: () => ["Change it", "Keep it as it is"],
  },
  other_sites: limits,
  // A site's, whose record is its gate.
  [GATE]: limits,
  [TASK]: {
    yes: "accountOk",
    skip: "account_unconfirmed",
    bySite: true,
    needs: (patch) => patch["accountOk"] !== undefined,
    doing: "try a download again with the person's account",
    asks: (_patch, params) => {
      const sites = params["sites"] as ReadonlyArray<string>;
      if (params["elsewhere"] === true) {
        const named = (k: string, words: Obj) =>
          [...new Set(params[k] as ReadonlyArray<string>)].flatMap((x) => words[x] ?? []).join(" ");
        return [
          `An AI agent asks to download this with your account at ${sites.join(", ")}.`,
          named("becauses", becauseWords),
          named("sources", sourceWords),
          "Say yes only if you want it.",
        ].join(" ");
      }
      const [them, accounts] = sites.length > 1 ? ["they are", "accounts"] : ["it is", "account"];
      return `An AI agent asks to try again now with your ${accounts} at ${sites.join(", ")}, though ${them} turning downloads away for now. Asking sooner may get your ${accounts} locked, or make the wait longer.`;
    },
    title: "Your account",
    answers: () => ["Try now with my account", "Wait"],
  },
  // The person reads the whole text in the form, so their yes is to it.
  terms: {
    yes: "termsOk",
    skip: "terms_unconfirmed",
    doing: "say that the person has read what Arroxy is for",
    asks: (patch) =>
      patch["value"] === "understood"
        ? termsPlain(translator("en", catalogs))
        : "An AI agent asks to forget that you have read what Arroxy is for. Downloads you add in Arroxy's window then wait until you say so again.",
    title: "Your answer",
    answers: (patch) =>
      patch["value"] === "understood"
        ? ["I understand", "Not now"]
        : ["Forget it", "Keep it as it is"],
  },
  usage_reports: {
    yes: "reportsOk",
    skip: "reports_unconfirmed",
    needs: (patch) => patch["value"] !== false,
    doing: "allow usage reports",
    asks: askedReports,
    title: "Usage reports",
    answers: (patch) =>
      patch["value"] === true
        ? ["Allow", "Don't change it"]
        : ["Forget my answer", "Keep my answer"],
  },
};

// The setting an item of a batch, or of its report, is about, if it is one of these.
const keyOf = (item: Obj | undefined): string | undefined => {
  const ref = item?.["ref"] as Obj | undefined;
  if (ref?.["_tag"] === "gate") return GATE;
  if (ref?.["_tag"] === "task") return TASK;
  const key = ref?.["_tag"] === "setting" ? ref["key"] : undefined;
  return typeof key === "string" && Object.hasOwn(settings, key) ? key : undefined;
};
const batchOf = (payload: Obj): ReadonlyArray<Obj> =>
  Array.isArray(payload["batch"]) ? (payload["batch"] as ReadonlyArray<Obj>) : [];

/** `payload` without a yes to a change of such a setting that the agent wrote itself. */
export const noOwnSettingYes = (payload: Obj): Obj =>
  !batchOf(payload).some(keyOf)
    ? payload
    : {
        ...payload,
        batch: batchOf(payload).map((item) => {
          const key = keyOf(item);
          const patch = item["patch"];
          if (key === undefined || typeof patch !== "object" || patch === null) return item;
          const { yes, bySite } = settings[key]!;
          return {
            ...item,
            patch: Object.fromEntries(
              Object.entries(patch).flatMap(([k, v]) =>
                k === "accounts" && key === TASK
                  ? []
                  : k !== yes
                    ? [[k, v]]
                    : bySite === true
                      ? [[k, []]]
                      : [],
              ),
            ),
          };
        }),
      };

/**
 * What `payload` does to such a setting beside another write, for the words that
 * refuse it; none where that needs no yes.  A form for it comes back as the
 * whole call again, which would make the other write twice.
 */
export const settingAmongOthers = (payload: Obj): string | undefined => {
  const batch = batchOf(payload);
  if (batch.length < 2) return undefined;
  for (const item of batch) {
    const s = settings[keyOf(item) ?? ""];
    const patch = (item["patch"] as Obj | undefined) ?? {};
    if (s !== undefined && (s.needs === undefined || s.needs(patch))) return s.doing;
  }
  return undefined;
};

interface Skipped {
  readonly key: string;
  readonly params: Obj;
  readonly revision?: unknown;
}

/**
 * The change of such a setting the core skipped for want of that yes: which,
 * what the skip says of it, with every site the skips name as `sites`, and the
 * setting's revision then; none for any other report, nor for one of several
 * writes, which a form's answer would make twice.
 */
export const settingSkip = (report: Obj): Skipped | undefined => {
  const [r, ...others] = (report["results"] as ReadonlyArray<Obj> | undefined) ?? [];
  const key = keyOf(r);
  if (r === undefined || key === undefined || others.length > 0) return undefined;
  const { skip, takes } = settings[key]!;
  const said = ((r["skipped"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap((s) => {
    const params = unwrap(s["params"] ?? {}) as Obj;
    return s["code"] === skip && (takes === undefined || takes(params)) ? [params] : [];
  });
  return said.length === 0
    ? undefined
    : {
        key,
        params: {
          ...said[0],
          sites: [...new Set(said.map((x) => x["site"]))],
          // All of them, or what a closed site risks is said.
          ...(said.every((x) => x["elsewhere"] === true) ? { elsewhere: true } : {}),
          ...(key === TASK
            ? {
                becauses: said.flatMap((x) => x["because"] ?? []),
                sources: said.flatMap((x) => x["source"] ?? []),
                // A yes to what a closed site risks is none to these, which it didn't name.
                accounts: said.every((x) => x["elsewhere"] === true)
                  ? [...new Set(said.flatMap((x) => x["account"] ?? []))]
                  : [],
              }
            : {}),
        },
        revision: r["revision"],
      };
};

// A setting's field in the form: its key, with no dot a host may read as a path.
const fieldOf = (key: string) => key.replace(/\W/g, "_");

/**
 * The form that puts the change `payload` makes to the person, and what comes
 * back with their answer: the very change they were shown, and the setting's
 * revision then.
 */
export const settingForm = (
  { key, params, revision }: Skipped,
  payload: Obj,
): readonly [form: Ask["form"], state: Obj] => {
  const patch = (batchOf(payload)[0]!["patch"] ?? {}) as Obj;
  const { asks, title, answers } = settings[key]!;
  const [change, keep] = answers(patch);
  return [
    {
      message: asks(patch, params),
      requestedSchema: {
        type: "object",
        properties: {
          [fieldOf(key)]: {
            type: "string",
            title,
            oneOf: [
              { const: "change", title: change },
              { const: "keep", title: keep },
            ],
          },
        },
        required: [fieldOf(key)],
      },
    },
    {
      setting: key,
      ref: batchOf(payload)[0]!["ref"],
      patch,
      revision,
      ...(settings[key]!.bySite === true
        ? { sites: params["sites"], accounts: params["accounts"] }
        : {}),
    },
  ];
};

/** Whether that form was the one asked. */
export const askedSetting = (state: unknown): boolean => {
  const key = (state as { readonly setting?: unknown } | undefined)?.setting;
  return typeof key === "string" && Object.hasOwn(settings, key);
};

/**
 * `payload` with the change the person was shown and their yes to it,
 * whatever the call holds by now, and skipped as `changed_since` where the
 * setting has changed since they were asked; none when they kept it as it is or
 * closed the form, which sends nothing.
 */
export const answeredSetting = (payload: Obj, state: unknown, r: Response): Obj | undefined => {
  const {
    setting,
    ref,
    patch,
    revision,
    sites = true,
    accounts = [],
  } = state as {
    readonly setting: string;
    readonly ref: Obj;
    readonly patch: Obj;
    readonly revision?: unknown;
    readonly sites?: ReadonlyArray<string>;
    readonly accounts?: ReadonlyArray<string>;
  };
  if (r.action !== "accept" || r.content?.[fieldOf(setting)] !== "change") return undefined;
  const change = {
    ref,
    ...(revision === undefined ? {} : { revision }),
    patch: {
      ...patch,
      [settings[setting]!.yes]: sites,
      ...(accounts.length > 0 ? { accounts } : {}),
    },
  };
  return { ...payload, batch: [change] };
};
