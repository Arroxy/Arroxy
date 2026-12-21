import { describe, expect, it } from "vitest";
import {
  admit,
  append,
  type Header,
  newRecord,
  parseRecord,
  proveCut,
  type Record,
  type Row,
} from "./record.ts";

// Rules from the release gate's steps (gate.ts) and its record (record.ts's
// interface comment); packages modeled on `packages/shell/package/packages.ts`.
const HEADER: Header = {
  version: "0.8.0",
  commit: "c".repeat(40),
  parent: "p".repeat(40),
  number: 1,
  dryRun: false,
  runner: "r".repeat(40),
  opened: "2026-11-17T20:00:00Z",
};
const row = (key: string, phase: Row["phase"], verdict: Row["verdict"], where = "-"): Row => ({
  key,
  phase,
  where,
  run: "-",
  start: "2026-11-17T20:01:00Z",
  end: phase === "started" ? "-" : "2026-11-17T20:02:00Z",
  verdict,
  note: "-",
});

/** The note's text with `rows` appended through the rules; throws on a refusal. */
const textOf = (rows: ReadonlyArray<Row>, header = HEADER): string => {
  let text = newRecord(header);
  for (const r of rows) {
    const out = append(parseRecord(text), r);
    if ("refused" in out) throw new Error(out.refused);
    text += `${out.line}\n`;
  }
  return text;
};
const recordOf = (rows: ReadonlyArray<Row>, header = HEADER): Record =>
  parseRecord(textOf(rows, header));
const refusal = (rows: ReadonlyArray<Row>, next: Row) => {
  const out = append(recordOf(rows), next);
  return "refused" in out ? out.refused : undefined;
};

const EXE = "Arroxy-win-x64-Setup.exe";

/** Every row a green candidate with `PACKAGES` has. */
const GREEN: ReadonlyArray<Row> = [
  row("ci/check-1", "ended", "green", "linux, windows"),
  row("ci/check-2", "ended", "green", "macos"),
  row("ci/screens-8", "ended", "green", "linux, windows"),
  row("ci/release-3", "ended", "green", "linux, windows, macos"),
  row("build/candidate", "ended", "green"),
  row("build/parent", "ended", "green"),
  ...[
    `2/${EXE}`,
    `3/${EXE}/from-parent`,
    `3/${EXE}/from-0.7.4`,
    `4/${EXE}`,
    "6/signed-in",
    "6/anonymous",
  ].flatMap((k) => [row(k, "started", "-"), row(k, "ended", "green")]),
  row(`8/${EXE}`, "ended", "green"),
  row(`uninstall/${EXE}`, "ended", "green"),
  row("5/none-older", "ended", "none_older"),
  row("7/mutants", "ended", "read"),
];

describe("the record", () => {
  it.each([
    ["a verdict the runner never writes", (t: string) => t.replace("| none_older |", "| passed |")],
    ["a line that isn't a row", (t: string) => `${t}a note added by hand\n`],
    ["an edited header", (t: string) => t.replace("dry_run: false", "dry_run: true\nextra: 1")],
    ["a pipe inside a cell", (t: string) => t.replace("| 7/mutants |", "| 7/mut|ants |")],
  ])("stops on text the runner didn't write: %s", (_, edit) => {
    expect(() => parseRecord(edit(textOf(GREEN)))).toThrow(/the record/);
  });

  it("has a journey end only after it started, and no started row for anything else", () => {
    expect(refusal([], row(`2/${EXE}`, "ended", "green"))).toMatch(/no started row/);
    expect(refusal([], row("ci/check-1", "started", "-"))).toMatch(/isn't a journey/);
  });

  it("appends nothing after the final verdict", () => {
    const closed = [row("final", "final", "red")];
    expect(refusal(closed, row("7/mutants", "ended", "read"))).toMatch(/final verdict/);
    expect(refusal([], row("7/mutants", "final", "read"))).toMatch(/only the key final/);
  });
});

describe("proveCut", () => {
  const same = { candidate: "a".repeat(40), cut: "a".repeat(40) };

  it("proves equal trees, whatever the diff says, but not a folder said to be left out of them", () => {
    expect(proveCut(same, [])).toBeUndefined();
    expect(proveCut(same, [], ".forgejo/")).toMatch(/still holds \.forgejo\//);
  });
});

describe("admit", () => {
  const closed = (h: Partial<Header>) =>
    recordOf([row("final", "final", "red")], { ...HEADER, ...h });

  it.each([
    ["0.8", [], /isn't a release version/],
    ["0.8.0-rc.1", [], /isn't a release version/],
    ["0.7.4", [], /isn't above 0.7.4/],
    ["0.8.0", ["0.7.4", "0.8.0"], /isn't above 0.8.0/],
  ])("refuses version %s when the releases are %j", (version, released, why) => {
    expect(admit("d".repeat(40), version, false, [], released)).toEqual({
      refused: expect.stringMatching(why),
    });
  });

  it("numbers candidates and dry runs of a version apart", () => {
    const records = [
      closed({ commit: "a".repeat(40), number: 1 }),
      closed({ commit: "b".repeat(40), number: 2 }),
      closed({ commit: "e".repeat(40), dryRun: true, version: "0.8.1" }),
    ];
    expect(admit("d".repeat(40), "0.8.0", false, records, [])).toEqual({ number: 3 });
    expect(admit("d".repeat(40), "0.8.0", true, records, [])).toEqual({ number: 1 });
  });
});
