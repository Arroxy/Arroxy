import { describe, expect, it } from "vitest";
import type { GateRun } from "./forgejo.ts";
import type { Judged } from "./judge.ts";
import {
  admit,
  append,
  builtAt,
  type Header,
  newRecord,
  type PackageRow,
  parseRecord,
  proveCut,
  type Record,
  type Row,
  standing,
  sweepRows,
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
const PACKAGES: ReadonlyArray<PackageRow> = [
  { name: "installer", file: EXE, os: "win", install: { by: "running" } },
  { name: "zip", file: "Arroxy-mac-arm64.zip", os: "mac", install: { by: "updater" } },
];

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
  it("reads back the header and rows the runner wrote", () => {
    const r = recordOf(GREEN);
    expect(r.header).toEqual(HEADER);
    expect(r.rows).toEqual(GREEN);
  });

  it("reads back a release's cut with its tree, and the folder the cut leaves out, and a header without one", () => {
    const cut = { commit: "u".repeat(40), tree: "t".repeat(40) };
    for (const header of [
      { ...HEADER, cut },
      { ...HEADER, cut: { ...cut, leavesOut: ".forgejo/" } },
    ])
      expect(recordOf([], header).header).toEqual(header);
    expect(recordOf([]).header.cut).toBeUndefined();
  });

  it("reads back the tree of a release's parent cut beside the cut's", () => {
    const header = {
      ...HEADER,
      cut: { commit: "u".repeat(40), tree: "t".repeat(40) },
      parentTree: "q".repeat(40),
    };
    expect(recordOf([], header).header).toEqual(header);
  });

  it("builds a release at its cut and a dry run at its commit", () => {
    expect(builtAt({ ...HEADER, cut: { commit: "u".repeat(40), tree: "t".repeat(40) } })).toBe(
      "u".repeat(40),
    );
    expect(builtAt(HEADER)).toBe(HEADER.commit);
  });

  it.each([
    ["a verdict the runner never writes", (t: string) => t.replace("| none_older |", "| passed |")],
    ["a line that isn't a row", (t: string) => `${t}a note added by hand\n`],
    ["an edited header", (t: string) => t.replace("dry_run: false", "dry_run: true\nextra: 1")],
    ["a pipe inside a cell", (t: string) => t.replace("| 7/mutants |", "| 7/mut|ants |")],
  ])("stops on text the runner didn't write: %s", (_, edit) => {
    expect(() => parseRecord(edit(textOf(GREEN)))).toThrow(/the record/);
  });

  it("takes each phase of a key once, so a red journey is never run again to green", () => {
    const red = [row(`2/${EXE}`, "started", "-"), row(`2/${EXE}`, "ended", "red")];
    expect(refusal(red, row(`2/${EXE}`, "started", "-"))).toMatch(/already/);
    expect(refusal(red, row(`2/${EXE}`, "ended", "green"))).toMatch(/already/);
  });

  it("has a journey end only after it started, and no started row for anything else", () => {
    expect(refusal([], row(`2/${EXE}`, "ended", "green"))).toMatch(/no started row/);
    expect(refusal([], row("ci/check-1", "started", "-"))).toMatch(/isn't a journey/);
  });

  it("gives a started row no verdict and every other row one", () => {
    expect(refusal([], row("build/candidate", "ended", "-"))).toMatch(/with no verdict/);
    expect(refusal([], row(`2/${EXE}`, "started", "green"))).toMatch(/with verdict/);
  });

  it("appends nothing after the final verdict", () => {
    const closed = [row("final", "final", "red")];
    expect(refusal(closed, row("7/mutants", "ended", "read"))).toMatch(/final verdict/);
    expect(refusal([], row("7/mutants", "final", "read"))).toMatch(/only the key final/);
  });
});

describe("proveCut", () => {
  const trees = { candidate: "a".repeat(40), cut: "b".repeat(40) };
  const same = { candidate: "a".repeat(40), cut: "a".repeat(40) };

  it("proves equal trees, whatever the diff says, but not a folder said to be left out of them", () => {
    expect(proveCut(same, [])).toBeUndefined();
    expect(proveCut(same, [], ".forgejo/")).toMatch(/still holds \.forgejo\//);
  });

  it("refuses differing trees, naming where they differ", () => {
    expect(
      proveCut(trees, [
        { status: "M", path: "README.md" },
        { status: "D", path: ".forgejo/a.yml" },
      ]),
    ).toMatch(/isn't the candidate's .*differ at README.md, \.forgejo\/a\.yml/);
  });

  it("proves a cut that only lacks the folder it was told to leave out, and nothing else", () => {
    const gone = [
      { status: "D", path: ".forgejo/workflows/a.yml" },
      { status: "D", path: ".forgejo/b.md" },
    ];
    expect(proveCut(trees, gone, ".forgejo/")).toBeUndefined();
    expect(proveCut(trees, gone)).toMatch(/isn't the candidate's/);
    expect(proveCut(trees, [...gone, { status: "M", path: "src/a.ts" }], ".forgejo/")).toMatch(
      /less \.forgejo\/.*src\/a\.ts/,
    );
    expect(proveCut(trees, [{ status: "A", path: ".forgejo/new.yml" }], ".forgejo/")).toMatch(
      /isn't the candidate's/,
    );
  });

  it("refuses a cut that keeps any file of the folder it was told to leave out, though the rest differs only by deletions", () => {
    const gone = [{ status: "D", path: ".forgejo/a.yml" }];
    expect(proveCut(trees, gone, ".forgejo/", [".forgejo/b.yml"])).toMatch(
      /still holds 1 file of \.forgejo\/.*\.forgejo\/b\.yml.*whole folder/,
    );
    expect(proveCut(trees, gone, ".forgejo/", [])).toBeUndefined();
  });

  it("refuses differing trees whose diff is empty, which only a wrong tree hash explains", () => {
    expect(proveCut(trees, [], ".forgejo/")).toMatch(/isn't the candidate's/);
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

  it("refuses a commit any record names, a dry run's included", () => {
    const dry = closed({ dryRun: true });
    expect(admit(HEADER.commit, "0.9.0", false, [dry], [])).toEqual({
      refused: expect.stringMatching(/0.8.0 dry run 1/),
    });
  });

  it("refuses while any record is open, so every command finds the one open record", () => {
    expect(admit("d".repeat(40), "0.9.0", true, [recordOf([])], [])).toEqual({
      refused: expect.stringMatching(/still open/),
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

describe("standing", () => {
  const of = (rows: ReadonlyArray<Row>, running: ReadonlyArray<string> = [], packages = PACKAGES) =>
    standing(recordOf(rows), packages, new Set(running));
  const stateOf = (s: ReturnType<typeof of>, key: string) =>
    s.steps.flatMap((x) => x.items).find((i) => i.key === key)?.state;

  it("is green once every step's every item is, the updater's own zip needing none, and never before the build lists the packages", () => {
    expect(of(GREEN).verdict).toBe("green");
    expect(of(GREEN.filter((r) => r.key !== `8/${EXE}`)).verdict).toBe("pending");
    expect(standing(recordOf(GREEN), undefined, new Set()).verdict).toBe("pending");
  });

  it("covers step 1 by a green run on each system, a passed-over one covering none, and is red on any counted red run", () => {
    const noMac = GREEN.filter((r) => r.key !== "ci/check-2");
    expect(stateOf(of(noMac), "1/macos")).toBe("pending");
    expect(
      stateOf(of([...noMac, row("ci/check-5", "ended", "passed_over", "macos")]), "1/macos"),
    ).toBe("pending");
    const s = of([...GREEN, row("ci/check-4", "ended", "red", "macos")]);
    expect(s.verdict).toBe("red");
    expect(stateOf(s, "ci/check-4")).toBe("red");
  });

  it("covers step 1's screens by a green screens.yml run on each of Linux and Windows, the queue's runs aside, and is red on a red one", () => {
    const noScreens = GREEN.filter((r) => !r.key.startsWith("ci/screens-"));
    // check.yml's run on Linux and Windows, which a queue run may have run only some screens of, covers none.
    expect(stateOf(of(noScreens), "1/screens linux")).toBe("pending");
    expect(of(noScreens).verdict).toBe("pending");
    const linuxOnly = of([...noScreens, row("ci/screens-9", "ended", "green", "linux")]);
    expect(stateOf(linuxOnly, "1/screens linux")).toBe("green");
    expect(stateOf(linuxOnly, "1/screens windows")).toBe("pending");
    const red = of([...GREEN, row("ci/screens-10", "ended", "red", "windows")]);
    expect(red.verdict).toBe("red");
    expect(stateOf(red, "ci/screens-10")).toBe("red");
    expect(stateOf(of(GREEN, ["ci/screens-11"]), "ci/screens-11")).toBe("going");
  });

  it("is red when a release build run is red, though its files were recorded", () => {
    expect(of([...GREEN, row("ci/release-6", "ended", "red", "parent: linux")]).verdict).toBe(
      "red",
    );
  });

  it("is pending while a counted run is still going", () => {
    const s = of(GREEN, ["ci/check-7"]);
    expect(s.verdict).toBe("pending");
    expect(stateOf(s, "ci/check-7")).toBe("going");
  });

  it("updates from 0.7.4 only the packages old Arroxy's updater takes", () => {
    const dmg = "Arroxy-mac-arm64.dmg";
    const s = of(
      GREEN,
      [],
      [
        ...PACKAGES,
        { name: "dmg", file: dmg, os: "mac", install: { by: "copying_from_disk_image" } },
      ],
    );
    const step3 = s.steps.find((x) => x.step === "3")?.items.map((i) => i.key);
    expect(step3).toEqual([`3/${EXE}/from-parent`, `3/${EXE}/from-0.7.4`, `3/${dmg}/from-parent`]);
  });

  it("reads a journey started and never ended as red, unless its runner still runs", () => {
    const rows = [row(`2/${EXE}`, "started", "-")];
    expect(stateOf(of(rows), `2/${EXE}`)).toBe("red");
    expect(stateOf(of(rows, [`2/${EXE}`]), `2/${EXE}`)).toBe("going");
  });

  it("waits on the maintainer's call for a real-site failure, which ships it as a known issue or makes it red", () => {
    const failed = GREEN.map((r) =>
      r.key === "6/anonymous" && r.phase === "ended" ? { ...r, verdict: "red" as const } : r,
    );
    expect(stateOf(of(failed), "6/anonymous")).toBe("pending");
    const shipped = of([...failed, row("6/anonymous/call", "ended", "known_issue")]);
    expect(shipped.verdict).toBe("green");
    expect(shipped.information).toEqual(new Set());
    expect(of([...failed, row("6/anonymous/call", "ended", "red")]).verdict).toBe("red");
  });

  it("marks rows ended after the first red one as information, a journey that never ended counting as red", () => {
    const after = row("5/none-older", "ended", "none_older");
    expect([...of([row("build/candidate", "ended", "red"), after]).information]).toEqual([
      "5/none-older",
    ]);
    expect([...of([row(`2/${EXE}`, "started", "-"), after]).information]).toEqual(["5/none-older"]);
  });
});

describe("sweepRows", () => {
  // Run fields as Forgejo 15's `actions/runs` returned them (2026-11-17);
  // numbers hand-written.
  const judged = (
    n: number,
    verdict: Judged["verdict"],
    sha = HEADER.commit,
    workflow_id = "check.yml",
  ): Judged<GateRun> => ({
    run: {
      id: n + 2,
      index_in_repo: n,
      status: "success",
      workflow_id,
      html_url: `https://forgejo.example/owner/arroxy/actions/runs/${n}`,
      prettyref: "queue",
      trigger_event: "push",
      created: "2026-11-17T19:00:00Z",
      commit_sha: sha,
    },
    rule: "queue",
    systems: ["linux", "windows"],
    verdict,
    why: "success",
  });
  const NOW = "2026-11-17T21:00:00Z";

  it("records each run that ended once, and answers the ones still going", () => {
    const out = sweepRows(
      recordOf([row("ci/check-1", "ended", "green")]),
      [judged(1, "green"), judged(2, "red"), judged(3, "going")],
      NOW,
    );
    expect(out.rows.map((r) => [r.key, r.verdict, r.where])).toEqual([
      ["ci/check-2", "red", "linux, windows"],
    ]);
    expect(out.going).toEqual(["ci/check-3"]);
  });

  it("records a run judged red after its row said green, as a job re-run later makes it", () => {
    const green = recordOf([row("ci/check-1", "ended", "green")]);
    const out = sweepRows(green, [judged(1, "red")], NOW);
    expect(out.rows.map((r) => [r.key, r.verdict])).toEqual([["ci/check-1/rerun", "red"]]);
    const after = recordOf([row("ci/check-1", "ended", "green"), ...out.rows]);
    expect(sweepRows(after, [judged(1, "red")], NOW).rows).toEqual([]);
    expect(standing(after, PACKAGES, new Set()).verdict).toBe("red");
  });

  it("says which rows are the parent's release build", () => {
    const out = sweepRows(recordOf([]), [judged(4, "green", HEADER.parent, "release.yml")], NOW);
    expect(out.rows.map((r) => [r.key, r.where])).toEqual([
      ["ci/release-4", "parent: linux, windows"],
    ]);
  });
});
