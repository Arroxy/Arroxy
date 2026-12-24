// The round with the real app: before a release a person or an agent uses the
// candidate's own package on each system, with the drives, folders and jobs
// users meet, and writes down on a sheet what they saw.  The gate reads the
// sheet; what a round tries is the round's own list, not the gate's.

/** The systems a release is tried on, by the names its sheets carry, with the names its packages do. */
export const ROUNDS = { linux: "linux", windows: "win", mac: "mac" } as const;
export type RoundSystem = keyof typeof ROUNDS;

export const isRoundSystem = (name: string): name is RoundSystem => Object.hasOwn(ROUNDS, name);

/** The row a round on `system` ends, which is also the name a record's `asks` gives it. */
export const roundKey = (system: RoundSystem) => `round/${system}`;

export interface Sheet {
  readonly package: string;
  readonly sha256: string;
  readonly verdict: "green" | "red";
  /** The steps whose last note isn't `done`, each with that note. */
  readonly open: ReadonlyArray<string>;
  /** The steps done in the end that had failed before, each with that note. */
  readonly failedFirst: ReadonlyArray<string>;
  readonly done: number;
}

const FIELD = /^(?:system|package|sha256|started|ended): /;
const NOTE = /^\d\d:\d\d:\d\d \| (\S+) \| (done|failed|not-tried) \| (.+)$/s;

/**
 * What the sheet of a round on `system` says.  It has the lines `system: `,
 * `package: ` (the file's name) and `sha256: `, may say when it `started: `
 * and `ended: `, holds a note a line, `<hh:mm:ss> | <step, one word> | <done,
 * failed or not-tried> | <what was seen>`, the last one on a step counting,
 * and ends with `RESULT: green` or `RESULT: red`.  Refuses a sheet that is
 * unfinished, has a line that is none of these, which could be a step that
 * failed, is of another system, or calls itself green with a step left open or
 * none done.
 */
export const readSheet = (
  text: string,
  system: RoundSystem,
): Sheet | { readonly refused: string } => {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const field = (name: string) =>
    lines
      .find((l) => l.startsWith(`${name}: `))
      ?.slice(name.length + 2)
      .trim() ?? "";
  const result = /^RESULT: (green|red)$/.exec(lines.at(-1)?.trim() ?? "")?.[1];
  if (result !== "green" && result !== "red")
    return { refused: "its last line isn't RESULT: green or RESULT: red" };
  const unread = lines.slice(0, -1).find((l) => !FIELD.test(l) && !NOTE.test(l));
  if (unread !== undefined)
    return {
      refused: `the gate can't read its line "${unread}"; a note is <hh:mm:ss> | <step> | <done, failed or not-tried> | <what was seen>`,
    };
  if (field("system") !== system)
    return { refused: `it is of ${field("system") || "no system"}, not ${system}` };
  const file = field("package");
  const sha256 = field("sha256").toLowerCase();
  if (file === "" || !/^[0-9a-f]{64}$/.test(sha256))
    return { refused: "it names no package with its sha256" };
  const notes = new Map<string, { how: string; said: string }>();
  const failed = new Map<string, string>();
  for (const l of lines) {
    const [, step, how, seen] = NOTE.exec(l) ?? [];
    if (step === undefined || how === undefined) continue; // A field, or the result.
    const said = `${step} ${how} (${seen})`;
    notes.set(step, { how, said });
    if (how === "failed") failed.set(step, said);
  }
  const open = [...notes.values()].filter((n) => n.how !== "done").map((n) => n.said);
  const failedFirst = [...failed].filter(([s]) => notes.get(s)?.how === "done").map(([, f]) => f);
  const done = notes.size - open.length;
  if (result === "green" && (open.length > 0 || done === 0))
    return { refused: `it says green with ${open.join(", ") || "no step done"}` };
  return { package: file, sha256, verdict: result, open, failedFirst, done };
};
