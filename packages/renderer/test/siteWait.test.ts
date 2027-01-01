// The waits Arroxy moves by itself until a site lets it in or can be read:
// which card a download shows, through its tries too, and the words on it.
import { Result } from "effect";
import { decodeStrict, read } from "@arroxy/contract/decode";
import { TaskRecord } from "@arroxy/contract/records";
import { expect, it } from "vitest";
import { formatWait } from "../src/lib/format.ts";
import type { Task } from "../src/store.ts";
import { siteWaitOf, stuckOf } from "../src/view/siteWait.ts";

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
    name: "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
    notices: [],
    actions: [],
    spec: {},
    choicesReach: "task",
    readsProfile: "builtin.1080p",
    want: "go",
    input: { _tag: "link", url: "https://www.youtube.com/watch?v=dFx7mAdeUpZ" },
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
