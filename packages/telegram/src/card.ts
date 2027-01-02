// A download as its message in the chat shows it: what it is, what it is
// downloaded as, how it stands, and what the person can do about it from here.
// How it stands is the client's own status line, as the window's rows say it, and
// what gets it past a wait or a failure is what its details offer, in their order:
// as a button where the chat may do it, and else in words, with where it is done.
// Its question is asked in it, and its profile picked in it (`View`).

import { lengthText } from "@arroxy/client/length";
import {
  fixesOf,
  inOrder,
  momentary,
  questionOf,
  statusOf,
  statusText,
  type Task,
  waitOf,
} from "@arroxy/client/status";
import { text } from "@arroxy/client/text";
import type { Said } from "./api.ts";
import { type Button, dataOf, inRows, partsOf, type Rows } from "./buttons.ts";
import { type PickGroup, pickerRows } from "./profiles.ts";
import { type Choosing, choosingAs, isOpen } from "./choosing.ts";
import { aloneOf, askedAs, type Draft, stepOf } from "./question.ts";
import { lines, type Text } from "./words.ts";
import { lastOf, type Wording } from "./wording.ts";

type Action = Task["actions"][number];
// What a button does though some of a download's unfinished file may go with it.
const plainly = new Set(["cancel", "retry", "check_again", "download_again"]);
/**
 * What a button of a card does to `t`, by the code of an action its record, its
 * wait, its failure or a notice offers, looked up again as it is pressed: none for one that
 * asks for more than a tap, or that is done at the computer.
 */
export const actionOf = (t: Task, code: string): Action | undefined =>
  [...t.actions, ...fixesOf(t), ...t.notices.flatMap((n) => n.actions ?? [])].find(
    (a) =>
      a.code === code &&
      a.call !== undefined &&
      a.slots === undefined &&
      (plainly.has(code) || (a.confirm === undefined && a.deletes === undefined)),
  );
/** The download a button is about: what every button of a card names after its verb. */
export const aboutOf = (
  data: string,
): { readonly verb: string; readonly task: string } | undefined => {
  const [verb, task] = partsOf(data);
  return verb === undefined || !task ? undefined : { verb, task };
};

const aloneButton = (t: Task, w: Wording): ReadonlyArray<Button> =>
  aloneOf(t) ? [{ label: w.say("just_that").text, data: dataOf("that", t.ref.id) }] : [];

/** What the person has open in a card, kept for this run alone: after a restart it stands as its download does. */
export interface View {
  /** The profile picker, at the tab of this name, or at the one the download's profile is in. */
  readonly picking?:
    | { readonly groups: ReadonlyArray<PickGroup>; readonly tab?: string | undefined }
    | undefined;
  readonly draft?: Draft | undefined;
  /** The entries of its list, to pick from. */
  readonly choosing?: Choosing | undefined;
  /** The attempt the person leaves for the one video its link was opened at, whose end is none of theirs. */
  readonly leaves?: number | undefined;
  /** The person said not now to its question, which takes it out of Downloads. */
  readonly refused?: true;
  /** Its link was sent while it was in Downloads already, so this message shows it once more. */
  readonly again?: boolean | undefined;
  /** The person has its item already, which its question alone doesn't say. */
  readonly had?: boolean | undefined;
}

export interface Card {
  readonly said: Said;
  /** How it stands, its figures aside: a card whose `stands` is as before has only moved on. */
  readonly stands: string;
  /** Nothing is to come of it by itself. */
  readonly over: boolean;
}

/**
 * What a download is called in the chat: its name, but for one added from a
 * file that has no title, which its whole path stands for.  `link`: it was added
 * by one, which is its name until its title is known, here without a sign-in in it.
 */
export const calledHere = (name: string, link: boolean): string => {
  if (!link) return /^(?:[\\/]|[A-Za-z]:[\\/])/.test(name) ? lastOf(name) : name;
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(name) ? URL.parse(name) : null;
  if (url === null || (url.username === "" && url.password === "")) return name;
  url.username = "";
  url.password = "";
  return url.href;
};
export const nameOf = (t: Task): string => calledHere(t.name, t.input._tag !== "file");
/** The same in little room: a link says its site and what follows, not how it is reached. */
export const shortNameOf = (t: Task): string => nameOf(t).replace(/^https?:\/\/(?:www\.)?/i, "");

// The longest label that has room beside another on a phone; half of it, beside two.
const SHORT = 20;
// Why a sign-in is waited for, where a new link is the nearer way past.
const aboutLink: ReadonlySet<unknown> = new Set(["link_refused", "link_refused_signed_in"]);

export const cardOf = (
  t: Task,
  w: Wording,
  { picking, draft, choosing, leaves, again, had }: View = {},
): Card => {
  const { say } = w;
  const x = w.words();
  const status = statusOf(t);
  const going = t.going !== undefined;
  const button = (code: string, label?: string): ReadonlyArray<Button> => {
    const action = actionOf(t, code);
    return action === undefined
      ? []
      : [
          {
            label: label ?? text(w.t, "action", action, undefined, w.name),
            data: dataOf("do", t.ref.id, code),
          },
        ];
  };
  const rowed = (
    how: { readonly stands?: string; readonly over?: true },
    rows: Rows,
    ...texts: ReadonlyArray<Text | undefined>
  ): Card => {
    const buttons = rows.filter((row) => row.length > 0);
    return {
      said: {
        ...lines(
          texts[0],
          again === true && how.over !== true
            ? say(questionOf(t) === undefined ? "already" : "already_asks")
            : undefined,
          ...texts.slice(1),
        ),
        ...(buttons.length === 0 ? {} : { buttons }),
      },
      stands:
        how.stands ??
        [status.key, status.coded?.code, ...buttons.flat().map((b) => `${b.data} ${b.label}`)].join(
          " ",
        ),
      over: how.over === true,
    };
  };
  const card = (
    how: { readonly stands?: string; readonly over?: true },
    buttons: ReadonlyArray<Button>,
    ...texts: ReadonlyArray<Text | undefined>
  ): Card => rowed(how, [buttons], ...texts);

  const over = (said: Said): Card => ({ said, stands: "done", over: true });
  const name = nameOf(t);
  const title = say("title", { title: name });
  const cancel = button("cancel");
  const fixes = [...new Set(fixesOf(t).map((a) => a.code))].flatMap((code) =>
    button(code, code === "retry" || code === "check_again" ? say("try_again").text : undefined),
  );
  const beside = (buttons: ReadonlyArray<Button>): Rows => {
    const longest = Math.max(0, ...buttons.map((b) => b.label.length));
    return inRows(buttons, longest > SHORT ? 1 : longest > SHORT / 2 ? 2 : 3);
  };

  if (leaves !== undefined && leaves === t.epoch)
    return card({ stands: "looking" }, [], say("looking"));
  const step = stepOf(t, draft, w);
  if (step?._tag === "look" && picking === undefined && isOpen(t, choosing)) {
    const { texts, rows } = choosingAs(t, choosing, w);
    return rowed({}, rows, title, ...texts);
  }
  if (picking !== undefined && (step !== undefined || pickable(t)))
    return rowed(
      {},
      pickerRows(
        picking.groups,
        { shown: picking.tab, now: t.readsProfile },
        {
          tab: (short) => dataOf("tab", t.ref.id, short),
          use: (short) => dataOf("use", t.ref.id, short),
        },
        { label: say("back").text, data: dataOf("close", t.ref.id) },
        say("all_profiles").text,
      ),
      title,
      say(step === undefined ? "which_again" : isList(t) ? "which_for_all" : "which"),
    );
  if (step !== undefined && step._tag !== "send") {
    const { texts, rows } = askedAs(t, step, w, aboutIt(t, w));
    return rowed(
      {},
      rows,
      title,
      ...texts,
      had === true && step._tag === "look" && step.list === undefined
        ? say("have_copy")
        : undefined,
    );
  }

  if (t.state._tag === "failed") {
    const help = w.failureHelp(t.state.failure);
    return rowed(
      {},
      [aloneButton(t, w), ...beside(fixes)],
      say("failed", { title: name }),
      status.coded && { text: x.code(status.coded.kind, status.coded) },
      help === undefined ? undefined : { text: help },
      ...thereOf(t, w),
    );
  }
  if (t.state._tag === "cancelled" && !going)
    return card({ over: true }, button("retry", say("after_all").text), title, say("cancelled"));
  if (t.state._tag === "done" && !going)
    return t.notices.some((n) => n.code === "duplicate")
      ? card(
          { over: true },
          [
            ...button("download_again", say("again").text),
            ...(t.input._tag === "link"
              ? [{ label: say("with_another").text, data: dataOf("copy", t.ref.id) }]
              : []),
          ],
          say("have", { title: name }),
        )
      : over(doneOf(name, t, w));

  // Before its site has said what it is, its name is its link.
  if (status.tone === "lookingUp" && t.summary?.title === undefined)
    return card({ stands: "looking" }, [], say("looking"));
  const wait = waitOf(t);
  if (wait?._tag === "held" && t.needsPerson)
    return rowed(
      {},
      [aloneButton(t, w), ...beside([...fixes, ...button("cancel", say("drop").text)])],
      title,
      ...heldAs(t, wait.hold, w),
    );
  const standing = wait?._tag === "held" && !momentary(wait.hold) ? wait.hold : undefined;
  const wrong = standing !== undefined && !inOrder(standing) ? standing : undefined;
  // How far it is, without its speed: a message is changed now and then.
  const moving =
    status.key.startsWith("status.fetching") && status.ratio !== undefined
      ? {
          ...status,
          key: "status.passing",
          values: { what: "status.downloading", percent: status.ratio },
        }
      : status;
  // The way past a pause stands before the download's own Pause, as in its row.
  const past = [...button("resume_add"), ...button("resume_downloads")];
  const now = [
    ...(past.length > 0 ? past : [...button("resume"), ...button("pause")]),
    ...(past.length > 0 || standing?.passes.startNow === true ? button("start_now") : []),
  ];
  const about =
    wrong !== undefined
      ? heldAs(t, wrong, w).slice(1)
      : standing !== undefined
        ? thereOf(t, w)
        : [];
  return rowed(
    {},
    [
      // Another profile gets no download past what holds it.
      pickable(t) && (wrong === undefined || fixes.length === 0)
        ? [
            {
              label: say("profile_is", { profile: w.name.profile(t.readsProfile) }).text,
              data: dataOf("pick", t.ref.id),
            },
          ]
        : [],
      ...beside([...(wrong === undefined ? [] : fixes), ...now, ...cancel]),
      alwaysFor(t, w),
    ],
    title,
    madeAs(t, w),
    wrong !== undefined && typeof status.values?.["until"] === "string"
      ? say("tries_at", { why: x.code("hold", wrong), at: x.due(status.values["until"]) })
      : { text: statusText(x, moving) },
    ...about,
  );
};

type Hold = Extract<NonNullable<ReturnType<typeof waitOf>>, { readonly _tag: "held" }>["hold"];
/** What keeps `t`, and as many others as make `count`, waiting for the person, and what they can do about it. */
export const heldAs = (
  t: Task,
  hold: Hold,
  w: Wording,
  count = 1,
): ReadonlyArray<Text | undefined> => {
  const why = (hold.params as { readonly why?: unknown } | undefined)?.why;
  const words = { text: w.words().code("hold", hold) };
  if (hold.code === "sign_in" && !aboutLink.has(why))
    return [words, w.say("sign_in_there", { site: w.name.site(t.site ?? ""), count })];
  if (hold.code === "terms_unread") return [words, w.say("terms_there", { count })];
  // A site that doesn't let Arroxy in, or can't be read yet: what may help, should it go on so.
  const there = thereOf(t, w, true);
  if ((hold.code === "turned_away" || hold.code === "page_unread") && there.length > 0)
    return [words, { text: "" }, w.say("if_it_keeps"), ...there];
  const help = w.holdHelp(hold);
  return [words, help === undefined ? undefined : { text: help }, ...thereOf(t, w)];
};

// The fixes of a sign-in, all on a site's page in Arroxy: one that makes a
// sign-in, and one that uses or mends the sign-in there is.
const signsIn = new Set(["sign_in", "sign_in_other_account"]);
const atItsSite = new Set(["always_sign_in", "turn_on_sign_in", "get_access", "confirm_at_site"]);
// The other fixes done at the computer that are named here: none whose words
// hold a path or a proxy's address.
const named = new Set([
  "pick_folder",
  "new_link",
  "try_with_account",
  "change_start_time",
  "find_it",
  "start_over",
  "use_own_key",
  "reset_tool",
  "reset_tool_and_retry",
  "set_up_again",
]);
const waitCode = (t: Task): string | undefined => {
  const wait = waitOf(t);
  return wait?._tag === "held" ? wait.hold.code : undefined;
};
/** What gets `t` past its wait or its failure that is done at the computer, and where. */
const thereOf = (t: Task, w: Wording, listed = false): ReadonlyArray<Text> => {
  const there = fixesOf(t).filter((a) => actionOf(t, a.code) === undefined);
  const sign = there.find((a) => signsIn.has(a.code) || atItsSite.has(a.code));
  const site = w.name.site(t.site ?? "");
  const rest = [...new Set(there.filter((a) => named.has(a.code)).map((a) => a.code))].map((code) =>
    text(
      w.t,
      "action",
      there.find((a) => a.code === code)!,
      undefined,
      w.name,
    ).replace(/…$/, ""),
  );
  if (listed)
    return [
      ...(waitCode(t) === "turned_away" ? [w.say("keeps.network")] : []),
      ...(sign === undefined
        ? []
        : [w.say(signsIn.has(sign.code) ? "keeps.sign_in" : "keeps.use_sign_in", { site })]),
      ...rest.map((what) => w.say("keeps.other", { what })),
    ];
  return [
    ...(sign === undefined
      ? []
      : [w.say(signsIn.has(sign.code) ? "sign_in_may_help" : "at_its_site", { site })]),
    ...rest.map((what) => w.say("there", { what })),
  ];
};

const isList = (t: Task) =>
  t.summary?.list !== undefined || t.choicesReach === "entries" || t.downloads !== undefined;
/** Whether another profile can be picked for it here: a download by itself that is still to come. */
export const pickable = (t: Task): boolean =>
  !isList(t) &&
  t.origin.length === 0 &&
  t.input._tag === "link" &&
  !["done", "failed", "cancelled"].includes(t.state._tag);

/** Whether its profile is one the person picked that its site's links don't get by themselves. */
export const pickedApart = (t: Task, w: Wording): boolean =>
  !w.one &&
  t.profileFrom === "download" &&
  t.site !== undefined &&
  t.origin.length === 0 &&
  t.line?.profile !== t.readsProfile;
const alwaysFor = (t: Task, w: Wording): ReadonlyArray<Button> =>
  pickedApart(t, w)
    ? [
        {
          label: w.say("always_for", { site: w.name.site(t.site!) }).text,
          data: dataOf("always", t.ref.id),
        },
      ]
    : [];

// What a download that waits for the person's word is: its site, and its length
// or how many its list has.
const aboutIt = (t: Task, w: Wording): Text | undefined => {
  const site = t.site === undefined ? undefined : w.name.site(t.site);
  const list = t.summary?.list;
  const size =
    list !== undefined
      ? list.total === undefined
        ? undefined
        : w.say("items", { count: list.total, entryWord: list.entryWord }).text
      : t.summary?.duration === undefined
        ? undefined
        : lengthText(Math.floor(t.summary.duration / 1000) * 1000);
  const text = [site, size].filter((x) => x !== undefined).join(" · ");
  return text === "" ? undefined : { text };
};

/** What it is downloaded as: its profile, which line gave it where that isn't the bot's own, and its size once known. */
export const madeAs = (t: Task, w: Wording): Text => {
  const profile = w.name.profile(t.readsProfile);
  const from = t.profileFrom;
  const as =
    from === undefined || from === "yours" || from === "download"
      ? profile
      : w.t(`code.profileFrom.${from}`, {
          profile,
          site: w.name.site(t.site ?? ""),
          defaultValue: profile,
        });
  const size = t.result?.size ?? t.size ?? t.summary?.size;
  return { text: size === undefined ? as : `${as} · ${w.name.bytes(size)}` };
};

// The most lines of what it has less of.
const LACKS = 3;
/** What stays of a done download's card where the person keeps it: what it was, as another message says the rest. */
export const keptOf = (name: string, t: Task | undefined, w: Wording): Said =>
  lines(
    w.say("title", { title: name }),
    t === undefined || t.downloads !== undefined ? undefined : madeAs(t, w),
  );
/** The message that a download, or a list, is done; `t`: its record, where it is still in Downloads. */
export const doneOf = (
  name: string,
  t: Task | undefined,
  w: Wording,
  /** A list's: a file of one of its downloads. */
  inside?: string,
): Said => {
  const { downloads } = t ?? {};
  const file = t?.outputs.flatMap((o) => o.files)[0];
  // Its folder's own name, never the path to it.
  const folder = (file ?? inside)?.split(/[\\/]/).at(-2);
  const didnt =
    downloads === undefined ? 0 : Math.max(0, (downloads.total ?? downloads.done) - downloads.done);
  const buttons: ReadonlyArray<Button> =
    t === undefined
      ? []
      : downloads !== undefined
        ? didnt === 0
          ? []
          : [
              {
                label: w.say("try_those", { count: didnt }).text,
                data: dataOf("those", t.ref.id),
              },
            ]
        : aloneOf(t)
          ? aloneButton(t, w)
          : t.input._tag === "link"
            ? [{ label: w.say("with_another").text, data: dataOf("copy", t.ref.id) }]
            : [];
  // Its link named the list it is in too, and nobody was asked which.
  const list = t === undefined ? undefined : actionOf(t, "take_list");
  const rows = [
    buttons,
    list === undefined
      ? []
      : [
          {
            label: text(w.t, "action", list, undefined, w.name),
            data: dataOf("do", t!.ref.id, "take_list"),
          },
        ],
    t === undefined ? [] : alwaysFor(t, w),
  ].filter((r) => r.length > 0);
  return {
    ...lines(
      w.say("done", { title: name }),
      t === undefined
        ? undefined
        : downloads === undefined
          ? madeAs(t, w)
          : w.say("list_done", { done: downloads.done, failed: didnt }),
      ...w
        .lacks(t?.notices ?? [])
        .slice(0, LACKS)
        .map((text) => ({ text })),
      folder ? w.say(downloads === undefined ? "done_in" : "done_inside", { folder }) : undefined,
    ),
    ...(rows.length === 0 ? {} : { buttons: rows }),
  };
};
