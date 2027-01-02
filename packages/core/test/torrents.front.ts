// The torrents of `torrents.lab.ts` behind the front, as clients read and write them.

import { expect } from "@effect/vitest";
import { Deferred, Effect } from "effect";
import { makeFront } from "../src/front.ts";
import { noParts } from "../src/parts.ts";
import { torrentOf, two } from "./torrents.fake.ts";
import { type Lab, runs, setup, until } from "./torrents.lab.ts";

export type Obj = { readonly [k: string]: any };
export const opened = Effect.gen(function* () {
  const lab = yield* setup;
  const front = makeFront({
    log: { tell: () => Effect.void, recent: () => Effect.succeed([]) },
    tasks: {
      whenInLine: () => {},
      entries: { countDue: Effect.void },
      endWatches: () => Effect.void,
    },
    settings: lab.settings,
    signIns: {},
    hub: lab.hub,
    startId: "s",
    tools: () => [],
    found: () => [],
    installs: () => [],
    notices: () => Effect.succeed([]),
    redact: (v: unknown) => v,
    routeChanged: Effect.void,
    settingsChanged: Effect.void,
    signInSourceChanged: Effect.void,
    results: {},
    snapshot: lab.db.snapshot,
    sharingEnds: lab.started.sharingEnds,
    parts: { ...noParts, torrents: lab.started.records, torrentCategories: lab.started.categories },
  } as unknown as Parameters<typeof makeFront>[0]);
  const call = (method: string, payload: Obj, client = "renderer", id?: string) =>
    front.call(
      method as never,
      payload as never,
      { device: "d", client, id } as never,
    ) as Effect.Effect<Obj, Obj>;
  const edit = (ref: Obj, patch: Obj, more: Obj = {}, client?: string) =>
    Effect.map(
      call("edit", { batch: [{ ref: { _tag: "torrent", ...ref }, patch }], ...more }, client),
      (r) => r["results"][0] as Obj,
    );
  const remove = (id: string, more: Obj = {}, client?: string) =>
    Effect.map(
      call("remove", { batch: [{ ref: { _tag: "torrent", id }, ...more }] }, client),
      (r) => r["results"][0] as Obj,
    );
  const get = (id: string, client?: string) =>
    call("get", { ref: { _tag: "torrent", id } }, client);
  const find = (where: Obj) =>
    Effect.map(call("find", { of: { _tag: "torrent", where } }), (r) =>
      r["records"].map((x: Obj) => x["message"]),
    );
  const added = (name: string, more: Obj = {}) =>
    Effect.map(edit({}, { file: base64(torrentOf(name, two)), ...more }), (r) => {
      expect(r).toMatchObject({ outcome: "created", created: { _tag: "torrent" } });
      return r["created"].id as string;
    });
  // What a record offers under `code`, done as a client does it.
  const press = (id: string, code: string) =>
    Effect.gen(function* () {
      const action = (yield* get(id))["actions"].find((a: Obj) => a["code"] === code);
      expect(action, code).toBeDefined();
      const { _tag, ...payload } = action["call"];
      return (yield* call(_tag, payload))["results"][0] as Obj;
    });
  return { front, lab, call, edit, remove, get, find, added, press };
});
export const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
export const finish = (lab: Lab, id: string) =>
  Effect.gen(function* () {
    yield* runs(lab, id);
    yield* Deferred.succeed(lab.fake.calls.get(id)!.end, undefined);
    yield* until("shared", () => lab.fake.calls.get(id)?.what === "share");
  });
