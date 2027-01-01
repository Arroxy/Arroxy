// What Arroxy is for has to be read once before anything new downloads, on a
// database 1.3.1 wrote: across the process boundary, by each way in that has no
// window (an agent's session, the CLI as a script runs it, a server's
// environment) and over a restart.  Which steps wait and what passes them is
// tested in process (packages/core/test/tasks.test.ts), and the form an agent's
// host shows in packages/mcp/test/tools.test.ts.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { programs } from "@arroxy/dev/testPrograms";
import * as fixture from "@arroxy/fixture-site/site";
import { runtime, runtimeEnvironment, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// 1.3.1's saved database, whose paused download is `later`.
const saved = fileURLToPath(
  new URL("../../core/test/captured/databases/1.3.1.db", import.meta.url),
);
let site: fixture.Site;
beforeAll(async () => {
  site = await fixture.start(["later", "new", "newer", "scripts"].map((id) => fixture.item(id)));
});
afterAll(() => site.close());

const call = (data: string, method: string, payload: unknown, client: "cli" | "mcp" = "cli") =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, client), (c) => c.call(method, payload))),
  ) as Promise<Obj>;
const arroxy = (data: string, ...args: ReadonlyArray<string>) =>
  new Promise<{ readonly code: number | null; readonly said: string }>((resolve) => {
    const child = spawn(runtime, [programs.cli, ...args], {
      env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: data, ...runtimeEnvironment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    for (const out of [child.stdout, child.stderr])
      out.on("data", (b: Buffer) => (said += b.toString("utf8")));
    child.on("close", (code) => resolve({ code, said }));
  });

/** A core that has just been updated from 1.3.1, its requests kept to the fixture site. */
const updated = async () => {
  const data = tempFolder("data");
  fs.copyFileSync(saved, path.join(data, "arroxy.db"));
  const start = (terms = false) => startDaemon(data, [], { terms });
  const daemon = start();
  await daemon.next("ready");
  await call(data, "edit", {
    batch: [
      {
        ref: { _tag: "setting", key: "route" },
        patch: { value: { _tag: "proxy", url: site.proxy } },
      },
    ],
  });
  return { data, start, daemon };
};
const add = async (data: string, id: string): Promise<Obj> =>
  (
    await call(
      data,
      "add",
      {
        inputs: [{ _tag: "link", url: fixture.link(id) }],
        choices: { folder: tempFolder("out") },
      },
      "mcp",
    )
  )["tasks"][0].ref;
// A task once it has ended or waits on a person: its state, and the hold it waits on.
const settled = async (data: string, ref: Obj) => {
  expect((await call(data, "wait", { ref, timeout: 60_000 }))["settled"]).toBe(true);
  const { state } = await call(data, "get", { ref });
  return state["wait"]?.["hold"]?.["code"] ?? state["_tag"];
};
const asks = async (data: string) =>
  ((await call(data, "get", { ref: { _tag: "queue" } }))["notices"] as ReadonlyArray<Obj>).some(
    (n) => n["code"] === "terms_unanswered",
  );

it("after an update, a new download waits until a person says they understand: one added before goes on, an agent can't say it for them, a script is told how, and it is asked once", async () => {
  const { data, start, daemon } = await updated();
  const fresh = await add(data, "new");
  expect(await settled(data, fresh)).toBe("terms_unread");
  const flags = ["--no-wait", "--folder", tempFolder("out")];
  const script = await arroxy(data, "add", fixture.link("scripts"), ...flags);
  expect(script.said).toContain("arroxy terms");

  const paused = (await call(data, "find", { of: { _tag: "task", where: { state: ["queued"] } } }))[
    "records"
  ].find((t: Obj) => t["ref"]["id"] !== fresh["id"]);
  // It was added paused.
  expect((await arroxy(data, "task", "resume-add", paused["ref"]["id"])).code).toBe(0);
  expect(await settled(data, paused["ref"])).toBe("done");

  const agents = await call(
    data,
    "edit",
    { batch: [{ ref: { _tag: "setting", key: "terms" }, patch: { value: "understood" } }] },
    "mcp",
  );
  expect(agents["results"][0]["skipped"]).toMatchObject([
    { code: "terms_unconfirmed", params: { command: "arroxy terms" } },
  ]);
  const read = await arroxy(data, "terms");
  expect(read.code).toBe(3);
  expect(read.said).toContain("You are responsible for what you download");
  expect(read.said).toContain("arroxy terms --yes");
  expect(await settled(data, fresh)).toBe("terms_unread");

  expect((await arroxy(data, "terms", "--yes")).code).toBe(0);
  expect(await settled(data, fresh)).toBe("done");
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await start().next("ready");
  expect(await asks(data)).toBe(false);
  expect(await settled(data, await add(data, "newer"))).toBe("done");
});

// No setting is written once the variable is there: any such write makes the
// core read its settings again, and would hide an answer its start missed.
it("a server started again with its owner's answer in its environment downloads what is new without asking, and `arroxy terms --yes` finds the answer given", async () => {
  const { data, start, daemon } = await updated();
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await start(true).next("ready");
  expect(await settled(data, await add(data, "new"))).toBe("done");
  expect(await asks(data)).toBe(false);
  expect((await arroxy(data, "terms", "--yes")).said).toContain(
    "You have said that you understand",
  );
});
