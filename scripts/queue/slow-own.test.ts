import { describe, expect, it } from "vitest";
import type { Status } from "../ci-wait.ts";
import { judgeSlow, slowOfRun } from "./slow-own.ts";

const RUN = "https://forgejo.example/antonio/arroxy/actions/runs/7";
const status = (context: string, description: string, target_url = RUN): Status => ({
  context,
  status: "success",
  target_url,
  description,
});
// As `describeFlagged` words a test past 40% of its limit, in the status of a job's headroom.
const OWN = "12.4 s of 30 s: scripts/land-queue.test.ts > parks a stack";
const OTHER = "13 s of 30 s: scripts/other.test.ts > is slow";

describe("a check's slow tests", () => {
  it("are the lines of the headroom statuses its own run recorded, not another run's, and not a job's failures or `none`", () => {
    const statuses = [
      status("headroom / manual windows", `${OWN}\n${OTHER}`),
      status("headroom / manual docker", "none"),
      status("failures / manual windows", "FAIL  |in process| a.test.ts > x"),
      status(
        "headroom / manual windows",
        "9 s of 30 s: scripts/old.test.ts > run before",
        "https://x/runs/6",
      ),
    ];
    expect(slowOfRun(statuses, RUN)).toEqual([OWN, OTHER]);
  });

  it("refuse when the test is one the branch wrote in a file it changed, not exempt", () => {
    const wrote = new Set(["scripts/land-queue.test.ts > parks a stack"]);
    const authored = (tests: ReadonlyArray<string>) => new Set(tests.filter((t) => wrote.has(t)));
    const changed = new Set(["scripts/land-queue.test.ts", "README.md"]);
    // Another test of the same changed file, which the branch didn't write, is the queue's to name.
    const sibling = "20 s of 30 s: scripts/land-queue.test.ts > an old slow one";
    expect(judgeSlow([OWN, OTHER, sibling], changed, authored, [])).toEqual([OWN]);
    expect(
      judgeSlow([OWN], changed, authored, ["scripts/land-queue.test.ts > parks a stack"]),
    ).toEqual([]);
    expect(judgeSlow([OWN], new Set(), authored, [])).toEqual([]);
  });
});
