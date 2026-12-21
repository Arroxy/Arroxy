import { describe, expect, it } from "vitest";
import * as os from "node:os";
import * as path from "node:path";
import { consolePage, OTHER_SCRIPTS, singleByte } from "./ci-windows-paths.ts";

describe("the Windows gate's paths and code pages", () => {
  it("count a code page as single-byte unless it is UTF-8 or double-byte", () => {
    expect(["437", "866", "1251", "1252"].every(singleByte)).toBe(true);
    expect(["65001", "936", "932", "949", "950", undefined, "x"].some(singleByte)).toBe(false);
  });

  // Where the tests run, after ci-prepare.sh: a garbled read-back of a path
  // fails a test only with both in force.
  it.runIf(process.platform === "win32" && process.env["CI"] !== undefined)(
    "on a Windows runner, put the tests' temp folder in a folder named in two scripts and their console at a single-byte code page",
    () => {
      expect(path.basename(os.tmpdir())).toBe(OTHER_SCRIPTS);
      expect(consolePage()).toSatisfy(singleByte);
    },
  );
});
