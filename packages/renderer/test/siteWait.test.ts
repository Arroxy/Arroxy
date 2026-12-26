// The waits Arroxy moves by itself until a site lets it in or can be read:
// which card a download shows, through its tries too, and the words on it.
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { TaskRecord } from "@arroxy/contract/records";
import { expect, it } from "vitest";
import { acting, type Mood, stillOf } from "../src/components/wait-picture/script.ts";
import { formatWait } from "../src/lib/format.ts";
import type { Task } from "../src/store.ts";
import { filledOf, firstLetter, moodOf, siteWaitOf, stuckOf } from "../src/view/siteWait.ts";

const at = "2026-12-22T12:00:00.000Z";
const later = "2026-12-22T18:00:00.000Z";

const hold = (code: string, params: object, check?: object) => ({
  code,
  cause: code === "turned_away" ? "network" : "site",
  message: "Held",
  params: { site: "youtube", tried: [], ...params },
  movedBy: "arroxy",
  since: at,
  ...(check ? { check } : {}),
  passes: { startNow: false, tryNow: true },
  actions: [],
});
const turnedAway = (check: object, params: object = {}) => hold("turned_away", params, check);
const unread = (check?: object) => hold("page_unread", { tool: "ytdlp" }, check);
const plainHold = (code: string, params: object, cause = "site") => ({
  ...hold(code, {}),
  params,
  cause,
});
/** The site's spacing, `seconds` long. */
const spaced = (seconds: number) => ({
  ...plainHold("pacing", { site: "youtube", cap: false }),
  until: new Date(Date.parse(at) + seconds * 1000).toISOString(),
});
const spacing = spaced(20);
const held = (h: object) => ({
  _tag: "queued",
  wait: { _tag: "held", message: "Held", step: "s1", output: "main", hold: h },
});

type Step = { again?: object; hold?: object; state?: string };
/** A link's task as the core sends it, refused unless the contract takes it; `again`: what its look-up tries to get past; `more`: its other steps. */
const task = (state: object, again?: object, more: ReadonlyArray<Step> = []): Task => {
  const { wait } = state as { readonly wait?: { readonly hold?: object } };
  const raw = {
    _tag: "task",
    ref: { _tag: "task", id: "t1" },
    revision: "1",
    message: "Waiting",
    name: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    notices: [],
    actions: [],
    spec: {},
    choicesReach: "task",
    readsProfile: "builtin.1080p",
    want: "go",
    input: { _tag: "link", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    add: "add-t1",
    origin: [],
    added: { at, client: "renderer" },
    epoch: 1,
    outputs: [],
    resolved: {},
    needsPerson: false,
    state,
    steps: [
      {
        ...(wait ? { state: "waiting" } : {}),
        ...(wait?.hold ? { hold: wait.hold } : {}),
        ...(again ? { again } : {}),
      },
      ...more,
    ].map((step, n) => ({
      id: `s${n + 1}`,
      kind: "probe",
      state: "running",
      outputs: [],
      ...step,
    })),
  };
  const taken = decodeStrict(TaskRecord, raw);
  expect(Result.isSuccess(taken), JSON.stringify(taken)).toBe(true);
  return read(TaskRecord, raw) as Task;
};

it.each([
  ["waiting for its next try", task(held(turnedAway({ last: at, next: later }))), false],
  [
    "while another download tries the site for all",
    task(held(turnedAway({ last: at, now: true }))),
    true,
  ],
  ["during its own try", task({ _tag: "active" }, turnedAway({ last: at })), true],
  [
    "during its own try, held a moment by the site's spacing",
    task(held(spacing), turnedAway({ last: at })),
    true,
  ],
  [
    "in line for its try",
    task(
      {
        _tag: "queued",
        wait: { _tag: "turn", message: "In line", movedBy: "arroxy", cause: "queue", step: "s1" },
      },
      turnedAway({ last: at }),
    ),
    true,
  ],
  [
    "during its own try, while the same item is looked up for another",
    task(held(plainHold("looking_up", { site: "youtube" })), turnedAway({ last: at })),
    true,
  ],
  [
    "during its own try, while a newer downloader is set up",
    task(held(plainHold("tool_setup", { tool: "ytdlp" }, "tool")), unread({ last: at })),
    true,
  ],
  [
    "during its own try, while the site is slow to answer",
    task(
      {
        _tag: "active",
        wait: {
          _tag: "quiet",
          message: "No answer yet",
          movedBy: "arroxy",
          cause: "network",
          step: "s1",
          site: "youtube",
          since: at,
        },
      },
      turnedAway({ last: at }),
    ),
    true,
  ],
  ["while Arroxy looks for a newer downloader", task(held(unread({ last: at, now: true }))), true],
])("a download its site keeps out stays in that wait %s", (_when, t, trying) => {
  const wait = siteWaitOf(t);
  expect(["turned_away", "page_unread"]).toContain(wait?.hold.code);
  expect(wait?.trying).toBe(trying);
});

it("a download held by anything else, or going on, is in no such wait", () => {
  expect(siteWaitOf(task(held(spacing)))).toBeUndefined();
  expect(siteWaitOf(task({ _tag: "active" }))).toBeUndefined();
});

it.each([
  ["the account's hourly budget", spaced(55 * 60)],
  ["a full set of look-ups", { ...plainHold("slot", { resource: "probe" }), cause: "resource" }],
  ["another download at the site", plainHold("pacing", { site: "youtube", cap: true })],
  ["the site asking to slow down", plainHold("cooldown", { site: "youtube" })],
  ["the site refusing this network", plainHold("blocked", { site: "youtube" }, "network")],
  ["no answer", plainHold("no_answer", { site: "youtube" }, "network")],
])("a try held by %s, which can last, shows that hold instead of the try", (_what, h) => {
  expect(siteWaitOf(task(held(h), turnedAway({ last: at })))).toBeUndefined();
});

it("a list whose entry tries again is in no such wait while another entry goes on, or while something that can last holds the try", () => {
  const active = { _tag: "active" };
  const again = turnedAway({ last: at });
  const cooling = plainHold("cooldown", { site: "youtube" });
  expect(siteWaitOf(task(active, again))).toBeDefined();
  expect(siteWaitOf(task(active, again, [{ state: "running" }]))).toBeUndefined();
  const held = task(active, undefined, [{ state: "waiting", again, hold: cooling }]);
  expect(siteWaitOf({ ...held, steps: held.steps.slice(1) } as Task)).toBeUndefined();
});

it.each([
  [
    "a site that asked to slow down",
    held(plainHold("cooldown", { site: "youtube" })),
    undefined,
    true,
  ],
  ["a try to get past such a wait", { _tag: "active" }, turnedAway({ last: at }), true],
  ["the site's spacing, however long", held(spaced(55 * 60)), undefined, false],
  [
    "the start time its person set",
    held(plainHold("starts_at", { at: later }, "want")),
    undefined,
    false,
  ],
])(
  "a link kept from being looked up by %s says so on its row only where something is wrong",
  (_what, state, again, offers) => {
    expect(stuckOf(task(state, again)) !== undefined).toBe(offers);
  },
);

it("a download whose link was looked up offers a way past only a wait its person ends", () => {
  const cooling = held(plainHold("cooldown", { site: "youtube" }));
  const past = (state: object, needsPerson: boolean) => {
    const t = task(state);
    const steps = t.steps.map((s) => ({ ...s, kind: "fetch" }));
    return stuckOf({ ...t, needsPerson, steps } as Task)?.hold.code;
  };
  expect(past(cooling, false)).toBeUndefined();
  expect(
    past(
      held({ ...plainHold("account_check", { site: "youtube" }, "sign_in"), movedBy: "person" }),
      true,
    ),
  ).toBe("account_check");
});

it("a download that waits for its person's answer shows the question, not a try", () => {
  const question = {
    _tag: "queued",
    wait: { _tag: "question", message: "Pick", movedBy: "person", cause: "choice", step: "s1" },
  };
  expect(siteWaitOf(task(question, turnedAway({ last: at })))).toBeUndefined();
});

it.each([
  ["half way", { last: at, next: later }, false, "2026-12-22T15:00:00.000Z", 0.5],
  ["at the last try", { last: at, next: later }, false, at, 0],
  ["on a clock set back", { last: at, next: later }, false, "2026-12-22T09:00:00.000Z", 0],
  ["once the next try is due", { last: at, next: later }, false, "2026-12-23T00:00:00.000Z", 1],
  ["during a try", { last: at }, true, at, 1],
  ["with no next try", { last: at }, false, later, 0],
  ["where Arroxy does nothing by itself", undefined, false, later, 0],
])(
  "the ring to the next try is as full as the wait has gone: %s",
  (_when, rounds, trying, now, full) => {
    expect(filledOf(rounds, trying, Date.parse(now))).toBe(full);
  },
);

const moods: ReadonlyArray<Mood> = ["nap", "door", "bot"];

it.each(moods)(
  "in the %s mood, he acts for about 30 seconds while Arroxy waits, then rests about 80% of the time, and never rests in a try",
  (mood) => {
    const rest = 25_000;
    const next = (trying: boolean, ms: number) => {
      const seen: Array<number> = [];
      const frames = acting(mood, trying);
      for (let left = ms; left > 0; left -= seen.at(-1)!) seen.push(frames.next().value.ms);
      return seen;
    };
    const waiting = next(false, 600_000);
    const opening = waiting.slice(0, waiting.indexOf(rest)).reduce((a, b) => a + b, 0);
    expect(opening).toBeGreaterThan(25_000);
    expect(opening).toBeLessThan(35_000);
    const rested = waiting.filter((ms) => ms === rest).length * rest;
    expect(rested / (600_000 - opening)).toBeGreaterThan(0.8 - rest / 600_000);
    expect(next(true, 600_000)).not.toContain(rest);
  },
);

it.each([
  ["nap", false, { eyes: "asleep" }],
  ["nap", true, { eyes: "open", mouth: "smile" }],
  ["door", false, { eyes: "open", mouth: "worried", hand: "rest" }],
  ["door", true, { eyes: "open", hand: "door" }],
  ["bot", false, { eyes: "open", hand: "up", tick: "off" }],
  ["bot", true, { eyes: "open", hand: "box", tick: "on" }],
] as const)(
  "standing still in the %s mood, trying %s, he shows what goes on",
  (mood, trying, pose) => {
    expect(stillOf(mood, trying)).toMatchObject({ ...pose, breathing: false, hop: false });
  },
);

it("the mascot naps for an unread page, checks a box where the site asked whether it's a bot, and stands at the door for any other refusal", () => {
  const mood = (h: object) => {
    const wait = siteWaitOf(task(held(h)));
    return wait && moodOf(wait);
  };
  expect(mood(unread())).toBe("nap");
  expect(mood(turnedAway({ last: at }, { bot: true }))).toBe("bot");
  expect(mood(turnedAway({ last: at }))).toBe("door");
});

it.each([
  ["2026-12-22T18:00:00.000Z", "6 hr"],
  ["2026-12-22T17:10:20.000Z", "5 hr 11 min"],
  ["2026-12-22T12:59:01.000Z", "1 hr"],
  ["2026-12-22T12:01:00.000Z", "1 min"],
  ["2026-12-22T12:00:59.000Z", "59 sec"],
  ["2026-12-22T12:00:00.200Z", "1 sec"],
  ["2026-12-22T12:00:00.000Z", undefined],
  ["2026-12-22T11:00:00.000Z", undefined],
])(
  "a wait until %s reads as %s at noon, never as less than is left nor as a time that has passed",
  (next, says) => {
    expect(formatWait("en", next, Date.parse(at))).toBe(says);
  },
);

it.each([
  ["en", "xHamster", "X"],
  ["tr", "izlesene", "İ"],
  ["ka", "იმედი", "ი"],
  ["de", "ßport", "ß"],
  ["hi", "हिन्दी", "हि"],
  ["ja", "ニコニコ動画", "ニ"],
  ["en", "4tube", "4"],
  ["en", "", undefined],
  ["en", "…", undefined],
])("in %s, the door of %s bears %s", (lang, name, letter) => {
  expect(firstLetter(lang, name)).toBe(letter);
});
