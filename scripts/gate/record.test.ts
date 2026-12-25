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
  gateOf,
  gateRow,
  setAside,
  shipped,
  standing,
  sweepRows,
  testedAt,
  unsteadyRow,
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

  it("keeps what a release ships behind, and the reason given for it", () => {
    const behind = {
      said: "Electron is 45.8.10, and 46.0.0 has been out for 9 days, a new major version",
      despite: "46.0.0 breaks sign-ins: next release",
    };
    expect(recordOf([], { ...HEADER, behind }).header.behind).toEqual(behind);
    expect(recordOf([]).header.behind).toBeUndefined();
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
    ["0.8.0", ["0.7.4", "0.8.1"], /isn't above 0.8.1/],
  ])("refuses version %s when the releases are %j", (version, released, why) => {
    expect(admit("d".repeat(40), version, false, [], released)).toEqual({
      refused: expect.stringMatching(why),
    });
  });

  it("takes a version whose own database is saved, as each is before its tag", () => {
    expect(admit("d".repeat(40), "1.0.1", false, [], ["1.0.0", "1.0.1"])).toEqual({ number: 1 });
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
  it("a candidate that holds older releases' databases is green only once its package opened each, never as having none older", () => {
    const packages = [{ name: "installer", file: EXE, os: "win", install: { by: "nsis" } }];
    const verdict = (rows: ReadonlyArray<Row>) =>
      standing(recordOf(rows), packages, new Set(), ["1.0.0", "1.0.1"]).verdict;
    const opened = (v: string) => [
      row(`5/${EXE}/from-${v}`, "started", "-"),
      row(`5/${EXE}/from-${v}`, "ended", "green"),
    ];
    expect(verdict(GREEN)).toBe("pending");
    expect(verdict([...GREEN, ...opened("1.0.0")])).toBe("pending");
    expect(verdict([...GREEN, ...opened("1.0.0"), ...opened("1.0.1")])).toBe("green");
    const after = { ...HEADER, version: "1.0.1" };
    expect(standing(recordOf(GREEN, after), packages, new Set(), []).verdict).toBe("pending");
  });

  it("each Windows installer, DMG and AppImage opens each older release's database, and no other package does", () => {
    const names = ["installer", "portable", "dmg", "zip", "appimage", "flatpak", "tar.gz"];
    const packages = names.map((name) => ({ name, file: name, os: "any", install: { by: "x" } }));
    const steps = standing(recordOf([]), packages, new Set(), ["1.0.0"]).steps;
    expect(steps.find((s) => s.step === "5")?.items.map((i) => i.key)).toEqual([
      "5/installer/from-1.0.0",
      "5/dmg/from-1.0.0",
      "5/appimage/from-1.0.0",
    ]);
  });
});

describe("the Intel Mac's package", () => {
  const dmg = (arch: string) => ({
    name: "dmg",
    file: `Arroxy-mac-${arch}.dmg`,
    os: "mac",
    arch,
    install: { by: "copying_from_disk_image" },
  });

  it("is asked for in steps 2, 3 and 8, not in 4 and 5, where a red row of it counts for nothing; Apple silicon's is asked for in all", () => {
    const of = (rows: ReadonlyArray<Row>) =>
      standing(recordOf(rows), [dmg("x64"), dmg("arm64")], new Set(), ["1.0.0"]);
    const steps = (arch: string) =>
      of([])
        .steps.filter((s) => s.items.some((i) => i.key.includes(`mac-${arch}`)))
        .map((s) => s.step);
    expect(steps("x64")).toEqual(["2", "3", "8"]);
    expect(steps("arm64")).toEqual(["2", "3", "4", "5", "8"]);
    const red = (file: string) => [
      row(`4/${file}`, "started", "-"),
      row(`4/${file}`, "ended", "red"),
      row("7/mutants", "ended", "read"),
    ];
    const intel = of(red("Arroxy-mac-x64.dmg"));
    expect([intel.verdict, [...intel.information]]).toEqual(["pending", []]);
    expect(of(red("Arroxy-mac-arm64.dmg")).verdict).toBe("red");
  });
});

describe("setAside", () => {
  const SAID = { cause: "machine", evidence: "the VM's log: disk full", fixed: "a larger disk" };
  const NOW = "2026-11-17T21:00:00Z";
  const PACKAGES = [{ name: "installer", file: EXE, os: "win", install: { by: "nsis" } }];
  /** The green candidate, with `key`'s verdict red. */
  const red = (key: string) =>
    GREEN.map((r) =>
      r.key === key && r.phase === "ended" ? { ...r, verdict: "red" as const } : r,
    );
  const verdictOf = (rows: ReadonlyArray<Row>) =>
    standing(recordOf(rows), PACKAGES, new Set(), []).verdict;
  const aside = (rows: ReadonlyArray<Row>, key: string, said = SAID) => {
    const out = setAside(recordOf(rows), key, said, NOW);
    if ("refused" in out) throw new Error(out.refused);
    return out.row;
  };

  it.each([
    [`4/${EXE}`, [`4/${EXE}`]],
    [`3/${EXE}/from-parent`, [`3/${EXE}/from-parent`]],
    ["6/anonymous", ["6/anonymous"]],
    [`8/${EXE}`, [`2/${EXE}`, `8/${EXE}`, `uninstall/${EXE}`]],
  ])(
    "a red %s set aside runs again on the same candidate, which its next result turns green, and both stay in the note",
    (key, with_) => {
      const rows = red(key);
      // A red step 6 waits for the maintainer's call instead.
      expect(verdictOf(rows)).toBe(key.startsWith("6/") ? "pending" : "red");
      const without = [...rows, aside(rows, key)];
      expect(verdictOf(without)).toBe("pending");
      expect(without.at(-1)?.where.split(", ")).toEqual(with_);
      const again = [...without, ...GREEN.filter((r) => with_.includes(r.key))];
      expect(verdictOf(again)).toBe("green");
      expect(textOf(again).match(new RegExp(`^\\| ${key} \\| ended .*$`, "gm"))).toEqual([
        expect.stringContaining("| red |"),
        expect.stringContaining("| green |"),
      ]);
      expect(textOf(again)).toMatch(/\(machine\): the VM's log: disk full; fixed: a larger disk/);
    },
  );

  it("a second result as red as the first makes the candidate red again, until that is set aside too", () => {
    const rows = red(`4/${EXE}`);
    const again = [...rows, aside(rows, `4/${EXE}`), ...rows.filter((r) => r.key === `4/${EXE}`)];
    expect(verdictOf(again)).toBe("red");
    expect(aside(again, `4/${EXE}`).key).toBe("repeat/2/machine");
  });

  it.each([
    [
      "candidate",
      [
        `2/${EXE}`,
        `3/${EXE}/from-parent`,
        `3/${EXE}/from-0.7.4`,
        `4/${EXE}`,
        `8/${EXE}`,
        "round/linux",
        `defender/${EXE}`,
      ],
    ],
    ["parent", [`3/${EXE}/from-parent`]],
  ])("the %s's build set aside takes the results of the packages it made", (label, gone) => {
    const run = (r: Row) => ({ ...r, run: "3" });
    const rows = [
      run(row(`dispatch/release-${label}`, "ended", "dispatched")),
      ...GREEN.map((r) => (r.key === `build/${label}` || r.key === "ci/release-3" ? run(r) : r)),
      row("round/linux", "ended", "green"),
      row(`defender/${EXE}`, "started", "-"),
      row(`defender/${EXE}`, "ended", "green"),
      run(row("ci/release-3/rerun", "ended", "red")),
    ];
    const left = recordOf([...rows, aside(rows, "ci/release-3/rerun")]).rows.map((r) => r.key);
    const checks = rows.map((r) => r.key).filter((k) => /^([2348]|round|defender)\//.test(k));
    expect(new Set(checks.filter((k) => !left.includes(k)))).toEqual(new Set(gone));
    expect(left).not.toContain(`build/${label}`);
  });

  it("a red CI run goes with its dispatch and is never judged again, so only a new run can pass", () => {
    const rows = [
      { ...row("dispatch/check-macos", "ended", "dispatched"), run: "2" },
      { ...row("ci/check-2", "ended", "red", "macos"), run: "2" },
    ];
    const r = recordOf([...rows, aside(rows, "ci/check-2")]);
    expect(r.rows.map((x) => x.key)).toEqual(["repeat/1/machine"]);
    const run = { id: 2, index_in_repo: 2, status: "success", workflow_id: "check.yml" };
    const judged = {
      run: {
        ...run,
        html_url: "-",
        prettyref: "x",
        trigger_event: "workflow_dispatch",
        created: "-",
        commit_sha: HEADER.commit,
      },
      rule: "strict" as const,
      systems: ["macos" as const],
      verdict: "green" as const,
      why: "success",
    };
    expect(sweepRows(r, [judged], NOW)).toEqual({ rows: [], going: [] });
  });

  it.each([
    ["a bug in Arroxy", red(`4/${EXE}`), `4/${EXE}`, { ...SAID, cause: "arroxy" }, /new candidate/],
    ["no cause", red(`4/${EXE}`), `4/${EXE}`, { ...SAID, cause: "" }, /new candidate/],
    ["no evidence", red(`4/${EXE}`), `4/${EXE}`, { ...SAID, evidence: " " }, /evidence/],
    ["nothing fixed", red(`4/${EXE}`), `4/${EXE}`, { ...SAID, fixed: "" }, /fixed/],
    ["a green result", GREEN, `4/${EXE}`, SAID, /only a red result/],
    ["a check that hasn't run", [], `4/${EXE}`, SAID, /no row/],
  ])("refuses %s", (_, rows, key, said, why) => {
    expect(setAside(recordOf(rows), key, said, NOW)).toEqual({
      refused: expect.stringMatching(why),
    });
  });

  describe("a red CI run the gate didn't start", () => {
    const at = (r: Row, run: string) => ({ ...r, run });
    const foreign = (where: string) => at(row("ci/screens-1", "ended", "red", where), "1");
    const dispatched = at(row("dispatch/screens-both", "ended", "dispatched", HEADER.commit), "2");
    const own = (where: string, verdict: Row["verdict"] = "green") =>
      at(row("ci/screens-2", "ended", verdict, where), "2");

    it("is set aside alone, its row and the evidence still in the note, when the gate's own run of the candidate is green on every system it covered", () => {
      const rows = [foreign("linux"), dispatched, own("linux, windows")];
      const all = [...rows, aside(rows, "ci/screens-1")];
      expect(recordOf(all).rows.map((r) => r.key)).toEqual([
        "dispatch/screens-both",
        "ci/screens-2",
        "repeat/1/machine",
      ]);
      expect(textOf(all)).toMatch(/^\| ci\/screens-1 \| ended .*\| red \|/m);
      expect(verdictOf([...GREEN, foreign("linux")])).toBe("red");
      expect(textOf(all)).toMatch(/ci\/screens-1 failed .*the VM's log: disk full/);
    });

    it("is set aside too when the gate's own run counts as passed, its failed file having passed alone", () => {
      const red = own("linux, windows", "red");
      const rows = [
        foreign("linux"),
        dispatched,
        red,
        unsteadyRow(recordOf([]), red, ["3"], ["a.test.ts"], "it read too early", NOW),
      ];
      expect(aside(rows, "ci/screens-1").where).toBe("ci/screens-1");
    });

    it("is set aside whatever system its row names, since a later run's verdicts hide its own", () => {
      const rows = [foreign("-"), dispatched, own("linux, windows")];
      expect(aside(rows, "ci/screens-1").where).toBe("ci/screens-1");
    });

    it.each([
      ["with no other run", [foreign("linux")]],
      [
        "with the gate's own run red too",
        [foreign("linux"), dispatched, own("linux, windows", "red")],
      ],
      [
        "with the gate's own run green but a job of it re-run since",
        [
          foreign("linux"),
          dispatched,
          own("linux, windows"),
          at(row("ci/screens-2/rerun", "ended", "red", "linux, windows"), "2"),
        ],
      ],
      [
        "with a system the gate's own run didn't cover",
        [foreign("linux"), dispatched, own("linux")],
      ],
      ["with a green run the gate didn't start either", [foreign("linux"), own("linux, windows")]],
      [
        "with the gate's own run on another commit",
        [foreign("linux"), { ...dispatched, where: "f".repeat(40) }, own("linux, windows")],
      ],
      [
        "with the gate's own run started before it",
        [foreign("linux"), dispatched, { ...own("linux, windows"), start: "2026-11-17T20:00:30Z" }],
      ],
      [
        "with only another workflow's run green",
        [
          foreign("linux"),
          at(row("dispatch/check-macos", "ended", "dispatched", HEADER.commit), "3"),
          at(row("ci/check-3", "ended", "green", "linux, windows"), "3"),
        ],
      ],
    ])("stays red %s", (_, rows) => {
      expect(setAside(recordOf(rows), "ci/screens-1", SAID, NOW)).toEqual({
        refused: expect.stringMatching(/can't start it again/),
      });
    });

    it.each([
      ["linux", "macos"],
      ["-", "-"],
    ])("stays red when it covered %s and the gate's own run of the workflow %s", (red, green) => {
      const rows = [
        at(row("ci/check-1", "ended", "red", red), "1"),
        at(row("dispatch/check-macos", "ended", "dispatched", HEADER.commit), "3"),
        at(row("ci/check-3", "ended", "green", green), "3"),
      ];
      expect(setAside(recordOf(rows), "ci/check-1", SAID, NOW)).toEqual({
        refused: expect.stringMatching(/can't start it again/),
      });
    });
  });

  it("a result comes from the tests of the commit its run was dispatched at", () => {
    const fixed = "f".repeat(40);
    const rows = [
      { ...row("dispatch/check-macos", "ended", "dispatched", HEADER.commit), run: "2" },
      gateRow(fixed, NOW),
      { ...row("ci/check-2", "ended", "red", "macos"), run: "2" },
    ];
    expect(testedAt(recordOf(rows), "ci/check-2")).toBe(HEADER.commit);
    expect(gateOf(recordOf(rows), "ci/check-2")).toBe(fixed);
  });

  it.each([
    ["scripts/gate/gate.ts", false],
    ["scripts/queue/forgejo.ts", false],
    ["scripts/release-build.test.ts", false],
    ["packages/core/test/tasks.test.ts", false],
    ["packages/journey/src/take.ts", false],
    ["packages/blackbox/test/startup.test.ts", false],
    [".forgejo/workflows/check.yml", false],
    ["vitest.config.ts", false],
    ["docs/adr/0001-one-daemon-per-user.md", false],
    ["CONTRIBUTING.md", false],
    ["scripts/release-build.ts", true],
    ["packages/shell/package/install.ts", true],
    ["packages/core/src/testing.ts", true],
    [".github/workflows/release.yml", true],
    ["packages/renderer/README.md", true],
    ["pnpm-lock.yaml", true],
  ])("a package may hold what %s changes: %s", (file, held) => {
    expect(shipped([file])).toEqual(held ? [file] : []);
  });

  it("sets aside a check that died without an end", () => {
    const rows = [row(`4/${EXE}`, "started", "-")];
    expect(aside(rows, `4/${EXE}`).where).toBe(`4/${EXE}`);
  });
});
