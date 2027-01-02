// The browser host as a browser runs it: a process of its own, spoken to in
// native messaging's frames over stdio, reaching the daemon a data folder
// names.  A hand-driven browser: what crosses the process boundary is the same
// bytes.

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import * as fixture from "@arroxy/fixture-site/site";
import { frame, frameReader } from "../../browser-host/src/frames.ts";
import { runtime, runtimeEnvironment, startDaemon, tempFolder } from "./daemon.ts";

const main = fileURLToPath(new URL("../../browser-host/src/main.ts", import.meta.url));

type Message = { readonly [k: string]: any };

const browser = (data: string) => {
  const child = spawn(runtime, [main], {
    env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: data, ...runtimeEnvironment },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const seen: Array<Message> = [];
  const waiting: Array<() => void> = [];
  let stderr = "";
  const read = frameReader((m) => {
    seen.push(m as Message);
    for (const w of waiting.splice(0)) w();
  });
  child.stdout.on("data", (b: Buffer) => void expect(read(b)).toBe(true));
  child.stderr.on("data", (b: Buffer) => (stderr += b.toString("utf8")));
  const exited = new Promise<number | null>((r) => child.once("close", (code) => r(code)));
  return {
    child,
    exited,
    stderr: () => stderr,
    send: (m: object) => void child.stdin.write(frame(JSON.stringify(m))),
    // The first message, sent already or to come, that `is` holds for.
    until: async (is: (m: Message) => boolean): Promise<Message> => {
      for (;;) {
        const at = seen.findIndex(is);
        if (at >= 0) return seen.splice(at, 1)[0]!;
        await new Promise<void>((r) => waiting.push(r));
      }
    },
  };
};

it("a browser hears that Arroxy is closed, then that it opened, and its extension adds a link and follows it until Arroxy stops", async () => {
  const site = await fixture.start([fixture.item("v1")]);
  const data = tempFolder("browser");
  const b = browser(data);
  try {
    b.send({ id: 1, call: "find", payload: { of: { _tag: "task" } } });
    expect(await b.until((m) => m["id"] === 1)).toEqual({ id: 1, failed: "not_ready" });
    b.send({ hello: { contract: CONTRACT_VERSION, version: "1" } });
    expect((await b.until((m) => "hello" in m))["hello"].state).toEqual({ is: "closed" });

    const daemon = startDaemon(data);
    await daemon.next("ready");
    await b.until((m) => m["state"]?.is === "ready");
    b.send({ id: 2, watch: true, payload: { of: { _tag: "task" } } });
    await b.until((m) => m["id"] === 2 && m["event"]?._tag === "live");
    b.send({
      id: 3,
      call: "add",
      payload: { key: "k", inputs: [{ _tag: "link", url: fixture.link("v1") }] },
    });
    const added = await b.until((m) => m["id"] === 3);
    expect(added).toMatchObject({ ok: { outcome: "created" } });
    const followed = await b.until((m) => m["id"] === 2 && m["event"]?._tag === "record");
    expect(followed["event"].record.ref).toEqual(added["ok"].tasks[0].ref);

    daemon.process.kill();
    await b.until((m) => m["id"] === 2 && m["end"] === true);
    await b.until((m) => m["state"]?.is === "closed");
    b.child.stdin.end();
    expect({ code: await b.exited, stderr: b.stderr() }).toEqual({ code: 0, stderr: "" });
  } finally {
    b.child.kill();
    await site.close();
  }
});

it("a browser connected as the person turns browsers away hears so, its calls refused, and hears when they may again", async () => {
  const data = tempFolder("browser-off");
  await startDaemon(data).next("ready");
  const turn = (value: boolean) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (c) =>
          c.call("edit", {
            batch: [{ ref: { _tag: "setting", key: "browser_extension" }, patch: { value } }],
          }),
        ),
      ),
    );
  const b = browser(data);
  try {
    b.send({ hello: { contract: CONTRACT_VERSION, version: "1" } });
    const is = (m: Message) => m["hello"]?.state.is ?? m["state"]?.is;
    await b.until((m) => is(m) === "ready");
    await turn(false);
    await b.until((m) => is(m) === "off");
    b.send({ id: 1, call: "find", payload: { of: { _tag: "task" } } });
    expect(await b.until((m) => m["id"] === 1)).toEqual({ id: 1, failed: "not_ready" });
    await turn(true);
    await b.until((m) => is(m) === "ready");
  } finally {
    b.child.kill();
  }
});
