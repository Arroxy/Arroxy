// The real CLI process with its stdout a pipe that closes after the first
// chunk, as `head` closes it: the run ends without a stack, with exit 0.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { served } from "@arroxy/contract/served";
import { fakeCore } from "./fakeCore.ts";

type Obj = { readonly [k: string]: unknown };

// Hand-written, modeled on a task record (records.ts).
const task = (id: string) => ({
  _tag: "task",
  ref: { _tag: "task", id },
  revision: "3",
  message: "Downloading",
  notices: [],
  actions: [],
});

describe("output whose reader stops early", () => {
  const readerStops = async (args: ReadonlyArray<string>, core: { dir: string }) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("../src/main.ts", import.meta.url)), ...args],
      {
        env: { ...process.env, ARROXY_DATA: core.dir },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    onTestFinished(() => void child.kill());
    let stderr = "";
    child.stderr.on("data", (c) => (stderr += String(c)));
    child.stdout.once("data", () => child.stdout.destroy());
    const [code] = (await once(child, "close")) as [number | null];
    return { code, stderr };
  };

  it("a list piped to a reader that stops early ends with exit 0 and no error", async () => {
    // Hand-written, modeled on a task record (records.ts), many of them: more
    // than a pipe holds.
    const records = Array.from({ length: 3000 }, (_, i) => task(String(i)));
    const core = await fakeCore({
      answer: (_m, p) =>
        (p as Obj)["ref"] !== undefined
          ? served()
          : (p as { of: Obj }).of["_tag"] === "task"
            ? { _tag: "records", records }
            : { _tag: "records", records: [] },
    });
    expect(await readerStops(["task", "list", "--json"], core)).toEqual({ code: 0, stderr: "" });
  });

  it("a watch piped to a reader that stops early ends with exit 0 and no error", async () => {
    // Hand-written, modeled on WatchEvent (calls.ts): more than a pipe holds,
    // then a core that stays open.
    const events = Array.from({ length: 4000 }, (_, i) => ({
      _tag: "record",
      cursor: String(i),
      view: 1,
      record: task(String(i)),
    }));
    const core = await fakeCore({ answer: () => served(), events });
    expect(await readerStops(["task", "watch"], core)).toEqual({ code: 0, stderr: "" });
  });
});
