// Short stories of what a crash can hurt, each with a seed for every write its
// database keeps and every file it moves, makes or removes, just after which
// the computer stops dead.  A made-up story meets a crash at a few of its
// writes; these leave none out.
//
// Story k, stopped at its change w, is seed 1,000,000,000 + 10,000 k + w; w 0
// plays it whole.  `pnpm stories crashes` counts each one's changes and plays
// them all (scripts/stories.ts).

import type { Step } from "./story.ts";

const FIRST = 1_000_000_000;
const EACH = 10_000;

const site = "example.org";
const v = (n: number) => `https://${site}/v${n}`;
const list0 = `https://${site}/list0`;
const wait = (seconds: number): Step => ({ _tag: "wait", seconds });
const press = (on: string, what: Extract<Step, { _tag: "press" }>["what"]): Step => ({
  _tag: "press",
  on,
  what,
});
const add = (n: number, more: Partial<Extract<Step, { _tag: "add" }>> = {}): Step => ({
  _tag: "add",
  link: v(n),
  fate: "fine",
  ...more,
});
const mood = (to: Extract<Step, { _tag: "mood" }>["mood"]): Step => ({
  _tag: "mood",
  site,
  mood: to,
});

const STORIES: ReadonlyArray<readonly [what: string, ReadonlyArray<Step>]> = [
  [
    "a paste looked up, one left out, and downloaded",
    [
      { _tag: "look", links: [v(1), v(2), v(3)], twins: [] },
      wait(10),
      { _tag: "tick", on: v(2), want: false },
      { _tag: "download" },
      wait(60),
    ],
  ],
  [
    "a paste downloaded while it is looked up, to start later",
    [
      { _tag: "look", links: [v(1), v(2)], twins: [v(3)], picture: true },
      wait(1),
      { _tag: "download", waits: true },
      wait(10),
      press(v(1), "start_now"),
      wait(60),
    ],
  ],
  [
    "a list, paused and let go",
    [
      { _tag: "list", link: list0, videos: [v(1), v(2), v(3)] },
      wait(3),
      press(list0, "pause"),
      wait(10),
      press(list0, "resume"),
      wait(60),
    ],
  ],
  [
    "a list, one of its downloads started now, then cancelled",
    [
      { _tag: "list", link: list0, videos: [v(1), v(2), v(3), v(4)] },
      wait(10),
      press(v(4), "start_now"),
      wait(10),
      press(list0, "cancel"),
      wait(30),
    ],
  ],
  [
    "downloads paused, cancelled and removed under way",
    [
      { _tag: "paste", links: [v(1), v(2), v(3)], twins: [] },
      wait(10),
      press(v(1), "pause"),
      press(v(2), "cancel"),
      press(v(3), "remove"),
      wait(10),
      press(v(1), "resume"),
      wait(60),
    ],
  ],
  [
    "a picture beside its video, and a connection that drops",
    [add(1, { picture: true }), add(2, { fate: "drops_once" }), wait(60), wait(60)],
  ],
  [
    "a download that fails, and its Retry",
    [add(1, { fate: "gone" }), wait(20), press(v(1), "retry"), wait(20)],
  ],
  [
    "a site that turns Arroxy away, and a Try now",
    [
      mood({ _tag: "refusing", why: "blocked" }),
      { _tag: "paste", links: [v(1), v(2)], twins: [] },
      wait(30),
      mood({ _tag: "open" }),
      press(v(1), "try_now"),
      wait(60),
    ],
  ],
  [
    "a bot check, and a sign-in",
    [
      mood({ _tag: "bot" }),
      add(1),
      wait(10),
      { _tag: "sign_in", site },
      wait(30),
      add(2, { fate: "members" }),
      wait(60),
    ],
  ],
  [
    "two links to one video, in one paste and in another",
    [
      { _tag: "paste", links: [v(1)], twins: [v(2)] },
      wait(3),
      add(3, { same: v(1) }),
      wait(10),
      press(v(1), "pause"),
      wait(10),
      press(v(1), "resume"),
      wait(60),
    ],
  ],
  [
    "the queue paused, a limit lowered, and Quit",
    [
      { _tag: "paste", links: [v(1), v(2), v(3)], twins: [] },
      wait(6),
      { _tag: "queue", want: "paused" },
      { _tag: "limits", site, to: { atOnce: 1, pause: 5, hour: 3 } },
      wait(10),
      { _tag: "restart", how: "quit" },
      { _tag: "queue", want: "go" },
      wait(60),
    ],
  ],
  [
    "a finished download removed, and a paste cleared and taken back",
    [
      add(1),
      wait(40),
      press(v(1), "remove"),
      wait(5),
      { _tag: "look", links: [v(2), v(3)], twins: [] },
      wait(8),
      { _tag: "clear" },
      wait(2),
      { _tag: "undo" },
      wait(2),
      { _tag: "download" },
      wait(60),
    ],
  ],
  [
    "a list removed under way",
    [
      { _tag: "list", link: list0, videos: [v(1), v(2), v(3)] },
      wait(12),
      press(list0, "remove"),
      wait(30),
    ],
  ],
];

/** Whether `seed` is one of these stories', stopped or whole. */
export const isCrash = (seed: number) => seed >= FIRST;
/** Whether `seed` stops one of them. */
export const isStop = (seed: number) => isCrash(seed) && seed % EACH > 0;

/** The seed of each story played whole. */
export const wholes: ReadonlyArray<number> = STORIES.map((_, k) => FIRST + EACH * k);

/** The seeds that stop the story of `whole` at each of its `changes`. */
export const stopsOf = (whole: number, changes: number): ReadonlyArray<number> => {
  if (changes >= EACH) throw new Error(`a story of ${changes} changes is too long to stop at each`);
  return Array.from({ length: changes }, (_, i) => whole + i + 1);
};

/** What chance decides in the core of `seed`: the same wherever its story stops, or its changes would be others each time. */
export const drawnFrom = (seed: number) => (isCrash(seed) ? seed - (seed % EACH) : seed);

// A site's own ways, before the first change that counts.
const BEFORE: ReadonlyArray<Step> = [
  { _tag: "limits", site, to: { atOnce: 2, pause: 2, hour: 0 } },
  { _tag: "answers", site, seconds: 2 },
];

/** The changes of a story played whole, from `spent`, what each of its steps began with (`play`). */
export const changesIn = (spent: ReadonlyArray<{ readonly changes: number }>): number =>
  (spent.at(-1)?.changes ?? 0) - (spent[BEFORE.length]?.changes ?? 0);

export const crashOf = (seed: number): ReadonlyArray<Step> => {
  const story = STORIES[Math.floor((seed - FIRST) / EACH)];
  if (story === undefined) throw new Error(`no story has the seed ${seed}`);
  const at = seed % EACH;
  return [
    ...BEFORE,
    ...(at === 0 ? [] : [{ _tag: "crash", writes: at, files: true } as const]),
    ...story[1],
  ];
};
