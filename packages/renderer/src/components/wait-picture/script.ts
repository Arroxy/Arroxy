// What the mascot does in each mood, step by step.
// Pure, so WaitPicture.tsx only plays it.

/** One moment: his lids, mouth and hand, how he leans; wait-picture.css draws each. */
export type Pose = {
  readonly eyes: "open" | "shut" | "asleep";
  readonly mouth: "breath" | "smile" | "worried" | "oh";
  readonly hand: "rest" | "door" | "knock" | "up" | "box";
  readonly tick: "off" | "on" | "falls";
  /** Degrees he leans, and how far he steps, in the drawing's pixels. */
  readonly lean: readonly [degrees: number, step: number];
  readonly breathing: boolean;
  /** Startled awake: one hop. */
  readonly hop: boolean;
};
type Frame = { readonly ms: number; readonly pose: Pose };
/** What he does once, if anything, then again and again, and the pose that says the same without motion. */
type Script = {
  readonly first: ReadonlyArray<Frame>;
  readonly loop: ReadonlyArray<Frame>;
  readonly still: Pose;
};

/** A step changes what it names of the pose before it; `blink`: he blinks as it starts. */
type Step = Partial<Pose> & { readonly ms: number; readonly blink?: true };

const plain: Pose = {
  eyes: "open",
  mouth: "smile",
  hand: "rest",
  tick: "off",
  lean: [0, 0],
  breathing: false,
  hop: false,
};

const BLINK = 190;

/** `still`: the step whose pose he keeps without motion. */
const script = (
  start: Partial<Pose>,
  steps: ReadonlyArray<Step>,
  { first = [], still = 0 }: { first?: ReadonlyArray<Frame>; still?: number } = {},
): Script => {
  const poses: Array<Pose> = [];
  for (const { ms: _, blink: __, ...change } of steps)
    poses.push({ ...(poses.at(-1) ?? { ...plain, ...start }), ...change });
  const loop = steps.flatMap(({ ms, blink }, i) => {
    const pose = poses[i]!;
    if (blink !== true) return [{ ms, pose }];
    return [
      { ms: BLINK, pose: { ...pose, eyes: "shut" as const } },
      { ms: ms - BLINK, pose },
    ];
  });
  return { first, loop, still: { ...poses[still]!, breathing: false } };
};

/** Each mood's script while Arroxy waits and while it tries. */
const scripts = {
  nap: {
    waiting: script({}, [
      { ms: 4000, eyes: "asleep", mouth: "breath", lean: [-4, 0], breathing: true },
    ]),
    trying: script(
      {},
      [
        { ms: 1300, blink: true },
        { ms: 2200, blink: true },
      ],
      { first: [{ ms: 1500, pose: { ...plain, hop: true } }] },
    ),
  },
  door: {
    waiting: script({ mouth: "worried" }, [
      { ms: 2600, lean: [2, 0] },
      { ms: 2200, blink: true, lean: [1, 0] },
      { ms: 1500, lean: [-1, 0] },
    ]),
    trying: script(
      {},
      [
        { ms: 1150, mouth: "oh", hand: "knock", lean: [5, 13] },
        { ms: 1250, mouth: "worried", hand: "door", lean: [3, 6] },
      ],
      { still: 1 },
    ),
  },
  bot: {
    waiting: script({ hand: "up" }, [
      { ms: 1000, mouth: "smile", tick: "off", lean: [1, 0] },
      { ms: 550, hand: "box", tick: "on", lean: [4, 0] },
      { ms: 2200, hand: "up", lean: [0, 0] },
      { ms: 1700, mouth: "oh", tick: "falls", lean: [1, 0] },
    ]),
    trying: script({ hand: "box", tick: "on" }, [
      { ms: 1500, lean: [3, 0] },
      { ms: 1500, blink: true, lean: [4, 0] },
    ]),
  },
} as const satisfies Record<string, { readonly waiting: Script; readonly trying: Script }>;

/**
 * `nap`: Arroxy waits for a newer downloader; `door`: the site turned it
 * away; `bot`: the site asked it to confirm it isn't a bot.
 */
export type Mood = keyof typeof scripts;

const scriptOf = (mood: Mood, trying: boolean): Script =>
  scripts[mood][trying ? "trying" : "waiting"];

/** The pose he keeps where he doesn't move. */
export const stillOf = (mood: Mood, trying: boolean): Pose => scriptOf(mood, trying).still;

/** While Arroxy waits, he acts for about this long at first, then for one loop after each rest. */
const OPENING = 30_000;
const REST = 25_000;

/**
 * What he does from when he comes into view, frame by frame, without end.
 * He mostly rests, still, while Arroxy waits, since a wait can last for hours
 * and motion costs processor time throughout; a try he acts out whole.
 */
export function* acting(mood: Mood, trying: boolean): Generator<Frame, never> {
  const { first, loop, still } = scriptOf(mood, trying);
  yield* first;
  if (trying) while (true) yield* loop;
  const once = loop.reduce((ms, f) => ms + f.ms, 0);
  for (let left = Math.round(OPENING / once); left > 0; left--) yield* loop;
  while (true) {
    yield { ms: REST, pose: still };
    yield* loop;
  }
}
