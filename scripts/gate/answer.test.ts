import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  answerProblem,
  type Expected,
  flatpakUpdateScript,
  type How,
  PARENT_LATER,
} from "./answer.ts";

const FROM_APP: How = { code: "from_app" };
const LINK: How = { code: "steps", params: { link: "https://example.test/releases" } };
const COMMAND: How = { code: "steps", params: { command: "flatpak update x.y.Z", quit: true } };

describe("the update answer a parent's package gives", () => {
  it.each<[Expected, How | undefined, string | undefined]>([
    ["from_app", FROM_APP, undefined],
    ["link", LINK, undefined],
    [{ command: "flatpak update x.y.Z" }, COMMAND, undefined],
    ["from_app", LINK, "the update answer is a link, where the package says from_app"],
    ["link", FROM_APP, "the update answer is from_app, where the package says link"],
    [
      { command: "flatpak update x.y.Z" },
      LINK,
      "the update answer is a link, where the package says the command flatpak update x.y.Z",
    ],
    [
      { command: "flatpak update x.y.Z" },
      { code: "steps", params: { command: "flatpak update other" } },
      "the update answer is the command flatpak update other, where the package says the command flatpak update x.y.Z",
    ],
    ["from_app", undefined, "the update answer is no update, where the package says from_app"],
  ])("%j given %j: %s", (expected, how, problem) => {
    expect(answerProblem(expected, how)).toBe(problem);
  });
});

// The script runs on the gate's Linux machine; a Windows checkout has no bash to run it with.
describe.skipIf(process.platform === "win32")("the Flatpak's update command", () => {
  /** Runs the script with a `flatpak` that knows both commits' times and refuses what the real one does. */
  const update = (parent: string, candidate: string) => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "flatpak-"));
    try {
      // Hand-written, modeled on Flatpak 1.16's output and its refusal of an older commit.
      fs.writeFileSync(
        path.join(bin, "flatpak"),
        `#!/bin/bash
case "$1 $*" in
  remotes*) printf 'arroxy-origin\thttp://127.0.0.1/repo/\n' ;;
  remote-info*--show-commit*) echo c0ffee ;;
  remote-info*)
    [ -n "${candidate}" ] || { echo "error: Unable to load summary" >&2; exit 1; }
    printf '      Commit: c0ffee\n        Date: %s\n' "${candidate}" ;;
  info*)
    echo '      Commit: dec0de'
    [ -z "${parent}" ] || printf '        Date: %s\n' "${parent}" ;;
  update*)
    echo "ran: $*"
    if [[ "$*" != *--commit=* && "${parent}" > "${candidate}" ]]; then
      echo "Error: Update is older than current version"
      exit 1
    fi ;;
esac
`,
        { mode: 0o755 },
      );
      const ran = spawnSync("bash", ["-c", flatpakUpdateScript("flatpak update x.y.Z")], {
        env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
        encoding: "utf8",
      });
      return { code: ran.status, lines: ran.stdout.trim().split("\n") };
    } finally {
      fs.rmSync(bin, { recursive: true });
    }
  };
  const EARLIER = "2026-12-23 06:42:07 +0000";
  const LATER = "2026-12-23 07:17:36 +0000";
  const PLAIN = "ran: update x.y.Z --user --noninteractive -y";

  it.each([
    ["earlier than the candidate", EARLIER, LATER],
    ["at the same time", EARLIER, EARLIER],
    ["at a time Flatpak doesn't say", "", LATER],
  ])("is the user's own when the parent was built %s", (_, parent, candidate) => {
    expect(update(parent, candidate)).toEqual({ code: 0, lines: [PLAIN] });
  });

  it("also names the candidate's commit when the parent was built later, and says so with both times", () => {
    expect(update(LATER, EARLIER)).toEqual({
      code: 0,
      lines: [
        `${PARENT_LATER} (${LATER}, ${EARLIER})`,
        "ran: update x.y.Z --commit=c0ffee --user --noninteractive -y",
      ],
    });
  });

  it("fails as the user's own when Flatpak doesn't say when the candidate was built", () => {
    expect(update(LATER, "")).toEqual({
      code: 1,
      lines: [PLAIN, "Error: Update is older than current version"],
    });
  });
});
