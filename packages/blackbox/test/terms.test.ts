// What Arroxy is for has to be read once before anything added in the window
// downloads, and holds nothing added elsewhere, on a database 1.3.1 wrote:
// across the process boundary, by each way in (the window's session, an agent's,
// the CLI as a script runs it, a server's environment) and over a restart.  Which steps wait and what passes them is
// tested in process (packages/core/test/tasks.test.ts), and the form an agent's
// host shows in packages/mcp/test/tools.test.ts.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { APP_LINKS } from "@arroxy/client/appLinks";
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
  site = await fixture.start(
    ["new", "newer", "agent", "agent2", "script", "script2"].map((id) => fixture.item(id)),
  );
});
afterAll(() => site.close());

const call = (
  data: string,
  method: string,
  payload: unknown,
  client: "cli" | "mcp" | "renderer" = "cli",
) =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, client), (c) => c.call(method, payload))),
  ) as Promise<Obj>;
const arroxy = (data: string, ...args: ReadonlyArray<string>) =>
  new Promise<{
    readonly code: number | null;
    readonly out: string;
    readonly err: string;
  }>((resolve) => {
    const child = spawn(runtime, [programs.cli, ...args], {
      env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: data, ...runtimeEnvironment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const said = { out: "", err: "" };
    child.stdout.on("data", (b: Buffer) => (said.out += b.toString("utf8")));
    child.stderr.on("data", (b: Buffer) => (said.err += b.toString("utf8")));
    child.on("close", (code) => resolve({ code, ...said }));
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
// An add's report.
const added = (data: string, id: string, client: "mcp" | "renderer") =>
  call(
    data,
    "add",
    {
      inputs: [{ _tag: "link", url: fixture.link(id) }],
      choices: { folder: tempFolder("out") },
    },
    client,
  );
// A task once it has ended or waits on a person: its state, and the hold it waits on.
const settled = async (data: string, ref: Obj) => {
  expect((await call(data, "wait", { ref, timeout: 60_000 }))["settled"]).toBe(true);
  const { state } = await call(data, "get", { ref });
  return state["wait"]?.["hold"]?.["code"] ?? state["_tag"];
};
const asks = async (data: string) =>
  (
    (await call(data, "get", { ref: { _tag: "queue" } }, "renderer"))[
      "notices"
    ] as ReadonlyArray<Obj>
  ).some((n) => n["code"] === "terms_unanswered");

it("after an update, what the window adds waits until a person says they understand, and what a script or an agent adds starts right away, each told once, beside a script's output, what using Arroxy means", async () => {
  const { data, start, daemon } = await updated();
  const inWindow = (await added(data, "new", "renderer"))["tasks"][0].ref;
  expect(await settled(data, inWindow)).toBe("terms_unread");

  const note = { code: "terms_note", params: { page: APP_LINKS.terms } };
  const agents = await added(data, "agent", "mcp");
  expect(agents["notices"]).toMatchObject([{ ...note, actions: [] }]);
  expect(await settled(data, agents["tasks"][0].ref)).toBe("done");
  expect((await added(data, "agent2", "mcp"))["notices"]).toEqual([]);

  const script = (id: string) =>
    arroxy(data, "add", fixture.link(id), "--folder", tempFolder("out"));
  const first = await script("script");
  expect(first.code).toBe(0);
  expect(first.err).toContain("you agree to download only what you have the right to");
  expect(first.out).not.toContain("you agree");
  expect((await script("script2")).err).not.toContain("you agree");

  const write = await call(
    data,
    "edit",
    { batch: [{ ref: { _tag: "setting", key: "terms" }, patch: { value: "understood" } }] },
    "mcp",
  );
  expect(write["results"][0]["skipped"]).toMatchObject([
    { code: "terms_unconfirmed", params: { command: "arroxy terms" } },
  ]);
  const read = await arroxy(data, "terms");
  expect(read.code).toBe(3);
  expect(read.out).toContain("You are responsible for what you download");
  expect(read.out).toContain("arroxy terms --yes");
  expect(await settled(data, inWindow)).toBe("terms_unread");

  expect((await arroxy(data, "terms", "--yes")).code).toBe(0);
  expect(await settled(data, inWindow)).toBe("done");
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await start().next("ready");
  expect(await asks(data)).toBe(false);
  expect(await settled(data, (await added(data, "newer", "renderer"))["tasks"][0].ref)).toBe(
    "done",
  );
});

// No setting is written once the variable is there: any such write makes the
// core read its settings again, and would hide an answer its start missed.
it("a server started again with its owner's answer in its environment downloads what is new without asking, and `arroxy terms --yes` finds the answer given", async () => {
  const { data, start, daemon } = await updated();
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await start(true).next("ready");
  expect(await settled(data, (await added(data, "new", "renderer"))["tasks"][0].ref)).toBe("done");
  expect(await asks(data)).toBe(false);
  expect((await arroxy(data, "terms", "--yes")).out).toContain("You have said that you understand");
});
