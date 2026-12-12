// Questions over the wire (ARCHITECTURE.md, Questions): only what crosses
// the process boundary, an answer from another session, Accept making the
// file a plain add makes, and a daemon restart.  The rules themselves are
// tested in process (core/test/questions.test.ts, tasks.test.ts).  A daemon
// of its own, since a journey restarts it.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const ids = ["second", "plain", "kept"];
let site: fixture.Site;
let daemon: Daemon;
let data: string;

const call = (method: string, payload: unknown, client = "cli") =>
  Effect.scoped(
    Effect.flatMap(connect(data, client), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
// An action's call, sent unread as the core wrote it.
const send = (action: Obj, client = "cli") => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload, client);
};
const actionOf = (q: Obj, code: string) =>
  (q["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === code)!;
const get = (ref: Obj) => call("get", { ref });
const add = (id: string, choices: Obj, client = "renderer") =>
  call("add", { inputs: [{ _tag: "link", url: fixture.link(id) }], choices }, client);
// Until the task waits on a person: here, its question with its prompts.
const asked = (task: Obj) => Effect.andThen(call("wait", { ref: task }), get(task));
const probes = (id: string) => site.requests.filter((r) => r === `GET /item/${id}`).length;

beforeAll(async () => {
  site = await fixture.start(ids.map((id) => fixture.item(id)));
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("an Interactive add", () => {
  it.live("is answered from another session, which fills a slot and builds no patch", () =>
    Effect.gen(function* () {
      const out = tempFolder("second");
      const added = yield* add("second", { "*": "ask", folder: out });
      const task = added["tasks"][0].ref;
      // The add says there is a question before any site was asked.
      expect(added["tasks"][0]["state"]["wait"]).toMatchObject({
        _tag: "question",
        movedBy: "person",
      });
      const rec = yield* asked(task);
      const q = rec["state"]["question"];
      expect(q["pending"]).toBeUndefined();
      const i = (q["prompts"] as ReadonlyArray<Obj>).findIndex((p) => p["choice"] === "names.item");
      expect(i).toBeGreaterThanOrEqual(0);
      const slot = (q["answer"]["slots"] as ReadonlyArray<Obj>).find((s) => s["prompt"] === i)!;
      // The CLI's session answers what the renderer's add asked.
      const call_ = structuredClone(q["answer"]["call"]);
      let at: any = call_;
      for (const k of (slot["at"] as ReadonlyArray<string | number>).slice(0, -1)) at = at[k];
      at[slot["at"].at(-1)] = "{id} answered";
      const report = yield* send({ call: call_ }, "cli");
      expect(report["results"][0]["outcome"]).toBe("changed");
      const done = yield* Effect.andThen(call("wait", { ref: task }), get(task));
      expect(done["state"]["_tag"]).toBe("done");
      expect(fs.readdirSync(out).filter((f) => f.startsWith("second answered."))).toHaveLength(1);
    }),
  );

  it.live("makes on Accept the file a plain add makes, its choices still the profile's", () =>
    Effect.gen(function* () {
      const plainOut = tempFolder("plain");
      const plain = (yield* add("plain", { folder: plainOut }))["tasks"][0].ref;
      yield* call("wait", { ref: plain });
      const askedOut = tempFolder("accepted");
      const task = (yield* add("plain", { "*": "ask", folder: askedOut, duplicates: "again" }))[
        "tasks"
      ][0].ref;
      const rec = yield* asked(task);
      yield* send(actionOf(rec["state"]["question"], "accept"));
      const done = yield* Effect.andThen(call("wait", { ref: task }), get(task));
      expect(done["state"]["_tag"]).toBe("done");
      expect(done["resolved"]["kind"]).toMatchObject({ source: "built_in" });
      const files = (dir: string) => fs.readdirSync(dir).filter((f) => !f.startsWith(".arroxy-"));
      expect(files(askedOut)).toEqual(files(plainOut));
      const [name] = files(plainOut);
      expect(fs.readFileSync(path.join(askedOut, name!))).toEqual(
        fs.readFileSync(path.join(plainOut, name!)),
      );
    }),
  );

  // The fixture's items are files, no video: under a video profile the task
  // asks which profile to make it under, and waits for a person.
  const noVideo = (out: string) =>
    Effect.gen(function* () {
      const added = yield* call(
        "add",
        {
          inputs: [{ _tag: "link", url: fixture.link("plain") }],
          profile: "builtin.1080p",
          choices: { folder: out, duplicates: "again" },
        },
        "renderer",
      );
      const task = added["tasks"][0].ref;
      const rec = yield* asked(task);
      const q = rec["state"]["question"];
      const prompt = (q["prompts"] as ReadonlyArray<Obj>)[0]!;
      expect(rec["state"]["_tag"]).not.toBe("failed");
      expect(prompt).toMatchObject({ _tag: "missing", kind: "video", from: "profile" });
      expect((prompt["options"] as ReadonlyArray<Obj>).map((o) => o["value"])).toEqual(
        expect.arrayContaining(["builtin.everything", "builtin.documents"]),
      );
      return { task, rec, q, prompt };
    });

  it.live(
    "a link with no video under a video profile asks, and goes on under the profile answered",
    () =>
      Effect.gen(function* () {
        const out = tempFolder("novideo");
        const { task, q, prompt } = yield* noVideo(out);
        const call_ = structuredClone(q["answer"]["call"]);
        const slot = (q["answer"]["slots"] as ReadonlyArray<Obj>).find((s) => s["prompt"] === 0)!;
        let at: any = call_;
        for (const k of (slot["at"] as ReadonlyArray<string | number>).slice(0, -1)) at = at[k];
        at[slot["at"].at(-1)] = "builtin.documents";
        expect(prompt["options"].map((o: Obj) => o["value"])).toContain("builtin.documents");
        const { _tag, ...payload } = call_;
        yield* call(_tag, payload, "cli");
        const done = yield* Effect.andThen(call("wait", { ref: task }), get(task));
        expect(done["state"]["_tag"]).toBe("done");
        expect(fs.readdirSync(out).filter((f) => !f.startsWith(".arroxy-"))).toHaveLength(1);
      }),
  );

  it.live("a link with no video under a video profile ends cancelled when the person cancels", () =>
    Effect.gen(function* () {
      const { task, rec } = yield* noVideo(tempFolder("novideo-cancelled"));
      yield* send(actionOf(rec, "cancel"));
      const after = yield* Effect.andThen(call("wait", { ref: task }), get(task));
      expect(after["state"]["_tag"]).toBe("cancelled");
    }),
  );

  it.live("keeps its question across a daemon restart without asking the site again", () =>
    Effect.gen(function* () {
      const out = tempFolder("kept");
      const task = (yield* add("kept", { "*": "ask", folder: out }))["tasks"][0].ref;
      const before = (yield* asked(task))["state"]["question"];
      expect(probes("kept")).toBe(1);
      daemon.process.kill("SIGTERM");
      yield* Effect.promise(() => daemon.exited);
      daemon = startDaemon(data);
      yield* Effect.promise(() => daemon.next("ready"));
      const after = (yield* asked(task))["state"]["question"];
      expect(after["opened"]).toBe(before["opened"]);
      expect(after["prompts"]).toEqual(before["prompts"]);
      expect(probes("kept")).toBe(1);
      yield* send(actionOf(after, "accept"));
      const done = yield* Effect.andThen(call("wait", { ref: task }), get(task));
      expect(done["state"]["_tag"]).toBe("done");
    }),
  );
});
