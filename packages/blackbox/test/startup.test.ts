// How a daemon starts and stops when its start goes wrong (ARCHITECTURE.md,
// Daemon, "Startup state"): it stays up, says why through the handshake,
// and drains on `stop` like any other.

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { encodeList } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { startDaemon, tempFolder } from "./daemon.ts";

const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e);

// A manifest as a build ships it, naming no tool.
const toolsSource = () => {
  const dir = tempFolder("tools-source");
  const keys = generateKeys();
  const list = encodeList({
    format: 1,
    sequence: 1,
    expires: "2099-01-01T00:00:00Z",
    hosts: [],
    consentRegions: [],
    extensionStores: [],
    tools: {},
    refused: [],
    orders: {},
  });
  fs.writeFileSync(path.join(dir, "manifest.json"), list);
  fs.writeFileSync(path.join(dir, "manifest.json.sig"), sign(list, keys.privateKey));
  fs.writeFileSync(path.join(dir, "manifest.pub"), keys.publicKey);
  return dir;
};

describe("a daemon whose start fails", () => {
  it.each([
    [
      "a file where it keeps its tools' folder",
      (data: string) => fs.writeFileSync(path.join(data, "tools"), "in the way"),
      { reason: { code: "data_folder_unwritable" } },
    ],
    [
      "a database that isn't one",
      // Hand-written: a file of something else where the database goes,
      // which SQLite reads as not a database.
      (data: string) => fs.writeFileSync(path.join(data, "arroxy.db"), "not a database"),
      { reason: { code: "database_corrupt" } },
    ],
  ] as const)("stays up after %s, saying why, and stops when asked", async (_, setup, why) => {
    const data = tempFolder("data");
    setup(data);
    const daemon = startDaemon(data, ["--tools", toolsSource()]);
    expect(await daemon.next("failed")).toMatchObject(why);
    const refused = await run(Effect.flip(Effect.scoped(connect(data, "cli"))));
    expect(refused).toMatchObject({
      refused: { code: "not_ready", params: { state: "failed" } },
      failure: why.reason,
    });
    const hello = await run(stop(data, "cli"));
    expect(hello.state).toMatchObject({ code: "failed", params: why });
    expect(await daemon.exited).toBe(0);
    expect(fs.existsSync(path.join(data, "discovery.json"))).toBe(false);
  });

  // Bug: the manifest was read before the lock, so a second daemon from a
  // broken install failed to start instead of saying the lock was held.
  it("from a broken install fails before it listens, unless another daemon holds the lock", async () => {
    const broken = toolsSource();
    fs.writeFileSync(path.join(broken, "manifest.json"), "not the list that was signed");
    const data = tempFolder("data");
    const alone = startDaemon(data, ["--tools", broken]);
    expect(await alone.exited).toBe(4);
    expect(await alone.next("failed")).toMatchObject({ reason: { code: "install_broken" } });
    await expect(alone.next("listening")).rejects.toThrow('before "listening"');

    const running = startDaemon(data);
    await running.next("ready");
    const second = startDaemon(data, ["--tools", broken]);
    await second.next("lock_held");
    expect(await second.exited).toBe(3);
    await run(stop(data, "cli"));
    expect(await running.exited).toBe(0);
  });

  it.each([
    [
      "a data folder it can't make",
      (folder: string) => {
        fs.writeFileSync(path.join(folder, "in the way"), "a file");
        return path.join(folder, "in the way", "data");
      },
      (data: string) => ({ reason: { code: "data_folder_unwritable", params: { path: data } } }),
    ],
    [
      "a lock it can't open",
      (data: string) => {
        fs.mkdirSync(path.join(data, "lock.db"));
        return data;
      },
      (data: string) => ({ reason: { code: "data_folder_unwritable", params: { path: data } } }),
    ],
    [
      "a damaged lock",
      (data: string) => {
        fs.writeFileSync(path.join(data, "lock.db"), "not a database");
        return data;
      },
      (data: string) => ({
        reason: { code: "database_corrupt", params: { path: path.join(data, "lock.db") } },
      }),
    ],
    [
      "a discovery file it can't write",
      (data: string) => {
        fs.mkdirSync(path.join(data, "discovery.json", "in the way"), { recursive: true });
        return data;
      },
      (data: string) => ({ reason: { code: "data_folder_unwritable", params: { path: data } } }),
    ],
  ] as const)("fails before it listens with %s, saying why", async (_, setup, why) => {
    const data = setup(tempFolder("data"));
    const daemon = startDaemon(data);
    expect(await daemon.exited).toBe(4);
    expect(await daemon.next("failed")).toMatchObject(why(data));
    await expect(daemon.next("listening")).rejects.toThrow('before "listening"');
  });
});
