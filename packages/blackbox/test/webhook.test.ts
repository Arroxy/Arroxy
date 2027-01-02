// The web address the core calls as downloads end: a real core, against a small
// server of the person's that notes what comes and answers as it is told.

import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };
const ref = { _tag: "webhook" };

// `holds`: it takes the call, and breaks off without an answer once `hangUp` says so.
const answers: Array<{ readonly status: number | "holds"; readonly to?: string }> = [];
let hangUp = () => {};
const came: Array<{ readonly path: string; readonly body: Obj }> = [];
let waiting: Array<() => void> = [];
const server = http.createServer((q, a) => {
  const parts: Array<Buffer> = [];
  q.on("data", (d: Buffer) => parts.push(d));
  q.on("end", () => {
    came.push({ path: q.url!, body: JSON.parse(Buffer.concat(parts).toString()) });
    const { status, to } = answers.shift() ?? { status: 200 };
    if (status === "holds") hangUp = () => void q.socket.destroy();
    else
      a.writeHead(status, to === undefined ? {} : { location: to }).end("a secret of the network");
    const all = waiting;
    waiting = [];
    for (const look of all) look();
  });
});
const calls = (so: (c: (typeof came)[number]) => boolean, count = 1) =>
  new Promise<ReadonlyArray<Obj>>((found) => {
    const look = () => {
      const all = came.filter(so);
      if (all.length < count) waiting.push(look);
      else found(all.map((c) => c.body));
    };
    look();
  });

let site: fixture.Site;
let daemon: Daemon;
let data: string;
let at: string;
const call = (method: string, payload: Obj, client: "cli" | "mcp" = "cli"): Promise<Obj> =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, client), (s: any) => s.call(method, payload))),
  ) as Promise<Obj>;
const edit = async (patch: Obj, client: "cli" | "mcp" = "cli"): Promise<Obj> =>
  (await call("edit", { batch: [{ ref, patch }] }, client))["results"][0];
const add = (...ids: ReadonlyArray<string>) =>
  call("add", { inputs: ids.map((id) => ({ _tag: "link", url: fixture.link(id) })) });
const until = (so: (hook: Obj) => boolean): Promise<unknown> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "cli"), (s) =>
        (s.watch({ of: ref }) as Stream.Stream<Obj, unknown>).pipe(
          Stream.filter((e) => e["_tag"] === "record" && so(e["record"])),
          Stream.runHead,
        ),
      ),
    ),
  );
const start = async () => {
  daemon = startDaemon(data);
  await daemon.next("ready");
};
const stop = async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
};

beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook/s3cret`;
  site = await fixture.start([
    ...["one", "two", "three", "four"].map((id) => fixture.item(id)),
    { ...fixture.item("walled"), signIn: true as const },
  ]);
  data = tempFolder("data");
  await start();
  await call("edit", {
    batch: [
      {
        ref: { _tag: "setting", key: "route" },
        patch: { value: { _tag: "proxy", url: site.proxy } },
      },
    ],
  });
});
afterAll(async () => {
  await stop();
  await site.close();
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});

it("a person's web address is called as a download is done or comes to need them, until it took each call, over a restart too, and an agent can neither set it nor read it", async () => {
  expect(await edit({ address: at }, "mcp")).toMatchObject({ skipped: [{ code: "person_only" }] });
  expect(await edit({ address: at, needsYou: true })).toMatchObject({ outcome: "changed" });
  expect(await call("get", { ref })).toMatchObject({ address: at, done: true, needsYou: true });
  const told = await call("get", { ref }, "mcp");
  expect(told).toMatchObject({ hasAddress: true });
  expect(JSON.stringify(told)).not.toContain("s3cret");

  // Sent on elsewhere, which isn't followed, so it is no call that arrived.
  answers.push({ status: 302, to: "/elsewhere" });
  await edit({ test: true });
  expect(await call("get", { ref })).toMatchObject({ last: { outcome: "refused", status: 302 } });
  expect(came).toEqual([
    { path: "/hook/s3cret", body: expect.objectContaining({ event: "test" }) },
  ]);

  await add("one");
  const [one] = await calls((c) => c.body["title"] === "Fixture one");
  expect(one).toMatchObject({
    event: "done",
    link: fixture.link("one"),
    files: [{ path: expect.stringMatching(/Fixture one.*\.mp4$/), bytes: 256 * 1024 }],
  });
  // One that gets no answer holds up no other.
  answers.push({ status: "holds" });
  await add("three");
  await calls((c) => c.body["title"] === "Fixture three");
  await add("four");
  await until((r) => r["waiting"] === 2);
  hangUp();
  await calls((c) => c.body["title"] === "Fixture four");
  expect(came.map((c) => c.body["title"]).filter((t) => /three|four/.test(t))).toEqual([
    "Fixture three",
    "Fixture four",
  ]);

  await add("walled");
  const [needs] = await calls((c) => c.body["event"] === "needs_you");
  expect(needs).toMatchObject({ why: "sign_in", downloads: 1 });

  // In trouble as it is called, and the core stops before the call comes again.
  answers.push({ status: 500 });
  await add("two");
  await calls((c) => c.body["title"] === "Fixture two");
  await stop();
  await start();
  const two = await calls((c) => c.body["title"] === "Fixture two", 2);
  expect(two[0]).toEqual(two[1]);
  expect(came.filter((c) => c.body["event"] === "needs_you")).toHaveLength(1);

  expect(await edit({ address: null })).toMatchObject({ outcome: "changed" });
  expect(await call("get", { ref })).toMatchObject({ hasAddress: false, waiting: 0 });
});
