import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { wakeable } from "./wake.ts";

describe("a driver's wait where it is told of a run's end", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wake-"));
    file = join(dir, "woken");
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("ends when it is told, or was during the work before it, and looks again soon after; untold, it takes its whole time", async () => {
    let now = 0;
    let tellAt = Infinity;
    const rest = wakeable(file, (ms) => {
      now += ms;
      if (now >= tellAt) {
        writeFileSync(file, `told at ${tellAt}`);
        tellAt = Infinity;
      }
      return Promise.resolve();
    });
    const waited = async () => {
      const from = now;
      await rest(15_000, 60_000);
      return now - from;
    };
    expect(await waited()).toBe(60_000);
    tellAt = now + 7_000;
    expect(await waited()).toBe(7_000);
    expect(await waited()).toBe(15_000);
    expect(await waited()).toBe(60_000);
    writeFileSync(file, "told while it worked");
    expect(await waited()).toBe(0);
  });
});
