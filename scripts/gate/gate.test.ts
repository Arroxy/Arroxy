import { describe, expect, it } from "vitest";
import { isReleaseVersion } from "../release-build.ts";
import { parentVersion } from "./gate.ts";

describe("the gate runner", () => {
  it.each(["0.8.0", "0.8.3", "1.0.0", "2.10.0"])(
    "builds the parent of %s as a plain release version below it, so no update channel arises",
    (version) => {
      const parent = parentVersion(version);
      expect(isReleaseVersion(parent)).toBe(true);
      const [a, b] = [parent, version].map((v) => v.split(".").map(Number));
      const below = a?.findIndex((n, i) => n !== b?.[i]) ?? -1;
      expect(below).toBeGreaterThanOrEqual(0);
      expect(a?.[below]).toBeLessThan(b?.[below] ?? 0);
    },
  );
});
