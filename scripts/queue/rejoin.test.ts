import { describe, expect, it } from "vitest";
import { HEADROOM_FAILED } from "../headroom.ts";
import { rejoinProofs } from "./rejoin.ts";
import type { Entry, Outcome } from "./store.ts";

const job = (name: string, file = "x.test.ts") => [`${name} failed:`, `  FAIL   ${file} > breaks`];

let ids = 0;
const left = (branch: string, outcome: Outcome): Entry => ({
  id: ++ids,
  branch,
  base: "b",
  vetted: `v${ids}`,
  caller: { pid: 1, start: null },
  joined: 0,
  outcome,
});
const ejected = (failures: ReadonlyArray<string>, more: Partial<Outcome> = {}): Outcome =>
  ({ kind: "ejected", at: 0, sha: "s", link: "red", failures, flake: false, ...more }) as Outcome;

describe("rejoinProofs", () => {
  it("asks for nothing of a branch never ejected, ejected as a maybe-flake or with no failing test file named, as an older queue's ejection for slow tests alone was, or whose newest entry since landed or was withdrawn, wherever the state lists it", () => {
    expect(rejoinProofs([], "a")).toBeUndefined();
    expect(
      rejoinProofs([left("a", ejected(job("linux suite"), { flake: true }))], "a"),
    ).toBeUndefined();
    expect(
      rejoinProofs(
        [
          left(
            "a",
            ejected([
              "linux suite failed:",
              `  ${HEADROOM_FAILED}`,
              "  2.1 s of 5 s: x.test.ts > breaks",
            ]),
          ),
        ],
        "a",
      ),
    ).toBeUndefined();
    for (const after of [
      { kind: "withdrawn", at: 0, by: "request" },
      { kind: "landed", at: 0, next: "n", tip: "t", link: "green" },
    ] as const) {
      const red = left("a", ejected(job("linux suite")));
      const since = left("a", after);
      // The state lists waiting entries ahead of those that left, so a newer one may come first.
      expect(rejoinProofs([red, since], "a")).toBeUndefined();
      expect(rejoinProofs([since, red], "a")).toBeUndefined();
    }
    expect(rejoinProofs([left("b", ejected(job("linux suite")))], "a")).toBeUndefined();
  });

  it("still asks for the files of an ejection when the branch's own check took it out of the queue since", () => {
    const red = left("a", ejected(job("linux suite")));
    const since = left("a", { kind: "withdrawn", at: 0, by: "check", why: "red" });
    expect(rejoinProofs([since, red], "a")?.proofs.map((p) => p.files)).toEqual([["x.test.ts"]]);
  });

  it("asks for each failing file on the runner kind whose job failed it, run as that job ran it, files sharing a runner and setup together, for an ejection through what the files import too", () => {
    const failures = [
      ...job("windows suite", "packages/core/test/x.test.ts"),
      ...job("windows suite", "packages/core/test/z.test.ts"),
      ...job("linux journeys", "packages/blackbox/test/y.test.ts"),
      ...job("windows journeys", "packages/blackbox/test/w.test.ts"),
    ];
    const expected = {
      link: "red",
      proofs: [
        {
          files: ["packages/core/test/x.test.ts", "packages/core/test/z.test.ts"],
          runner: "windows",
          suite: true,
          runtime: "electron",
        },
        { files: ["packages/blackbox/test/y.test.ts"], runner: "docker" },
        { files: ["packages/blackbox/test/w.test.ts"], runner: "windows", runtime: "electron" },
      ],
      unproven: [],
    };
    expect(rejoinProofs([left("a", ejected(failures))], "a")).toEqual(expected);
    expect(
      rejoinProofs([left("a", ejected(failures, { flake: true, through: true }))], "a"),
    ).toEqual(expected);
  });

  it("asks for a file the branch was ejected for twice on Linux and Windows both, and names one no runner it failed on runs alone", () => {
    const again = (file: string, second = "windows journeys") => [
      left("a", ejected(job("linux suite", file))),
      left("a", ejected(job(second, file))),
    ];
    expect(rejoinProofs(again("x.test.ts"), "a")?.proofs.map((p) => p.runner)).toEqual([
      "docker",
      "windows",
    ]);
    const journey = "packages/shell/test/app.journey.test.ts";
    expect(rejoinProofs(again(journey), "a")?.proofs.map((p) => p.runner)).toEqual(["windows"]);
    const packaged = "packages/shell/test/appimage.package.test.ts";
    expect(rejoinProofs(again(packaged, "linux journeys"), "a")).toMatchObject({
      proofs: [],
      unproven: [packaged],
    });
  });
});
