import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { snapshotTaker } from "../dev/catalog/sheet.ts";

test("a browser that can't start fails a take with how to fix it, without ending the process, and the next take starts it again", async () => {
  let launches = 0;
  const taker = snapshotTaker({
    launch: () => {
      launches++;
      return Promise.reject(new Error("Chromium distribution 'chrome' is not found"));
    },
    // The renderer's build is still running when the launch has already failed.
    build: () => new Promise<void>((done) => setImmediate(done)),
  });
  const png = path.join(tmpdir(), "sheet-never-taken.png");
  const fix = /install Chrome.*playwright install chromium/s;
  await expect(taker.take("fresh", png)).rejects.toThrow(fix);
  await expect(taker.take("fresh", png)).rejects.toThrow(fix);
  expect(launches).toBe(2);
});

test("a build that fails fails the take that asked, and the next take builds again", async () => {
  let builds = 0;
  const taker = snapshotTaker({
    launch: () => Promise.resolve({ close: () => Promise.resolve() } as never),
    build: () => {
      builds++;
      return Promise.reject(new Error("the build broke"));
    },
  });
  const png = path.join(tmpdir(), "sheet-never-taken.png");
  await expect(taker.take("fresh", png)).rejects.toThrow("the build broke");
  await expect(taker.take("fresh", png)).rejects.toThrow("the build broke");
  expect(builds).toBe(2);
  await taker.close();
});
