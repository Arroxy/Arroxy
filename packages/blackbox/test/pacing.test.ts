// How many steps run at once and how hard a site is asked, driven over the
// contract: each resource's slots, the site's cooldown after a 429 with Try
// now, and a route change (ARCHITECTURE.md, Waits).  A daemon of its own,
// since these journeys change its slots, rate-limit the fixture site and
// change the route.  Every wait is on the daemon's events or the site's.

import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// Cut off a quarter of the way in, the first time each is fetched, so a
// download is running while the test acts.
const busy = fixture.item("busy", 1024 * 1024, 256 * 1024);
const moving = fixture.item("moving", 1024 * 1024, 256 * 1024);
// Lookups the site answers only once the test releases them.
const lookups = ["look", "p1", "p2", "p3"].map((id) => ({
  ...fixture.item(id),
  probeStalls: true,
}));
const plain = ["r1", "r2", "q1"].map((id) => fixture.item(id));

let site: fixture.Site;
let daemon: Daemon;
let data: string;
let out: string;

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const actionOf = (rec: Obj | undefined, code: string) => {
  const a = ((rec?.["actions"] ?? []) as ReadonlyArray<Obj>).find((x) => x["code"] === code);
  if (a === undefined)
    throw new Error(`no ${code} among ${(rec?.["actions"] ?? []).map((x: Obj) => x["code"])}`);
  return a;
};
const setting = (key: string, value: unknown) =>
  Effect.map(
    call("edit", { batch: [{ ref: { _tag: "setting", key }, patch: { value } }] }),
    (r) => r["results"][0] as Obj,
  );
const add = (id: string) =>
  Effect.map(
    call("add", {
      inputs: [{ _tag: "link", url: fixture.link(id) }],
      choices: { folder: out },
    }),
    (r) => r["tasks"][0].ref as Obj,
  );
const done = (task: Obj) =>
  Effect.flatMap(call("wait", { ref: task }), () => call("get", { ref: task }));
// The task's record once it satisfies `pred`, on the daemon's events.
const until = (task: Obj, pred: (r: Obj) => boolean) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "record" && pred((e as Obj)["record"])),
        Stream.map((e) => (e as Obj)["record"] as Obj),
        Stream.runHead,
      ),
    ),
  ).pipe(Effect.map((o) => (o._tag === "Some" ? o.value : {})));
const holdOf = (r: Obj) => r["state"]["wait"]?.["hold"] as Obj | undefined;
const stepOf = (r: Obj, kind: string) =>
  (r["steps"] as ReadonlyArray<Obj>).find((x) => x["kind"] === kind)!;
// The site's requests for one path, a range or none.
const requested = (p: string) => site.requests.filter((r) => r === p || r.startsWith(`${p} `));
const promise = <A>(p: Promise<A>) => Effect.promise(() => p);

beforeAll(async () => {
  site = await fixture.start([busy, moving, ...lookups, ...plain]);
  data = tempFolder("data");
  out = tempFolder("out");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(setting("route", { _tag: "proxy", url: site.proxy }));
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("slots", () => {
  it.live("run a lookup beside a download when downloads take their one slot", () =>
    Effect.gen(function* () {
      expect((yield* setting("slots.network", 1))["outcome"]).toBe("changed");
      const download = yield* add("busy");
      yield* promise(site.stalled("busy"));
      // The download holds the one network slot; the lookup has its own.
      const lookup = yield* add("look");
      yield* promise(site.held("look"));
      site.release("look");
      // Looked up, its own download waits for the network's slot.
      const waiting = yield* until(lookup, (r) => holdOf(r)?.["code"] === "slot");
      expect(holdOf(waiting)?.["params"]).toEqual({ resource: "network" });
      expect(stepOf(waiting, "probe")["state"]).toBe("done");
      // The stalled download gives way; the lookup's download then runs.
      yield* send(actionOf(yield* call("get", { ref: download }), "cancel"));
      expect((yield* done(lookup))["state"]["_tag"]).toBe("done");
      expect((yield* setting("slots.network", null))["outcome"]).toBe("changed");
    }),
  );

  it.live("let running steps finish when lowered, holding new ones", () =>
    Effect.gen(function* () {
      const first = yield* add("p1");
      const second = yield* add("p2");
      yield* promise(site.held("p1"));
      yield* promise(site.held("p2"));
      // Two lookups run, the shipped two slots; one slot from now on.
      expect((yield* setting("slots.probe", 1))["outcome"]).toBe("changed");
      const third = yield* add("p3");
      const held = yield* until(third, (r) => holdOf(r)?.["code"] === "slot");
      expect(holdOf(held)?.["params"]).toEqual({ resource: "probe" });
      expect(stepOf(held, "probe")["resource"]).toBe("probe");
      expect(stepOf(held, "fetch")["resource"]).toBe("network");
      expect(requested("GET /item/p3")).toEqual([]);
      // Neither running lookup was stopped: both finish.
      site.release("p1");
      site.release("p2");
      expect((yield* done(first))["state"]["_tag"]).toBe("done");
      expect((yield* done(second))["state"]["_tag"]).toBe("done");
      expect(requested("GET /item/p1")).toHaveLength(1);
      expect(requested("GET /item/p2")).toHaveLength(1);
      site.release("p3");
      expect((yield* done(third))["state"]["_tag"]).toBe("done");
    }).pipe(
      // Whatever failed, nothing it left holds the next journey's lookups.
      Effect.ensuring(
        Effect.suspend(() => {
          for (const id of ["p1", "p2", "p3"]) site.release(id);
          return Effect.ignore(setting("slots.probe", null));
        }),
      ),
    ),
  );
});

describe("a person's own limits of a site", () => {
  it.live("hold until taken back, and an AI agent asks for more only with the person's yes", () =>
    Effect.gen(function* () {
      const ref = { _tag: "gate", site: "fixture" };
      const write = (client: "cli" | "mcp", patch: Obj, atomic = false) =>
        Effect.scoped(
          Effect.flatMap(connect(data, client), (s) =>
            s.call("edit", { batch: [{ ref, patch }], ...(atomic ? { atomic } : {}) }),
          ),
        ) as Effect.Effect<Obj, unknown, never>;
      const gate = call("get", { ref });
      const shipped = yield* gate;
      // A site nobody asked yet is there to set too, but not among those in use.
      const sites = (where: Obj) =>
        Effect.map(call("find", { of: { _tag: "gate", where } }), (f) =>
          (f["records"] as ReadonlyArray<Obj>).map((r) => r["ref"]["site"]),
        );
      expect(yield* sites({ every: true })).toEqual(
        // One of them takes no sign-in, and has no limits of its own.
        expect.arrayContaining(["youtube", "pixiv"]),
      );
      expect(yield* sites({})).not.toContain("youtube");
      expect(
        (yield* write("cli", { limits: { atOnce: 3, hour: 40 } }))["results"][0],
      ).toMatchObject({
        outcome: "changed",
        changed: [
          ["limits", "atOnce"],
          ["limits", "hour"],
        ],
      });
      const own = yield* gate;
      expect(own).toMatchObject({ atOnce: { most: 3 }, hour: { most: 40, own: 0 } });
      expect((yield* write("mcp", { limits: { atOnce: 9 } }))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "limits_unconfirmed",
            params: { command: "arroxy limits set fixture --at-once 9" },
          },
        ],
      });
      // Taking back a person's stricter number asks for more too.
      expect((yield* write("mcp", { limits: null }))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [
          { code: "limits_unconfirmed", params: { command: "arroxy limits reset fixture" } },
        ],
      });
      const others = (client: "cli" | "mcp", value: Obj | null) =>
        Effect.scoped(
          Effect.flatMap(connect(data, client), (s) =>
            s.call("edit", {
              batch: [{ ref: { _tag: "setting", key: "other_sites" }, patch: { value } }],
            }),
          ),
        ) as Effect.Effect<Obj, unknown, never>;
      const unconfirmed = { outcome: "refused", skipped: [{ code: "limits_unconfirmed" }] };
      expect((yield* others("mcp", { atOnce: 9 }))["results"][0]).toMatchObject(unconfirmed);
      expect((yield* others("cli", { atOnce: 1 }))["results"][0]["outcome"]).toBe("changed");
      expect((yield* others("mcp", null))["results"][0]).toMatchObject(unconfirmed);
      expect((yield* write("mcp", { limits: { atOnce: 2 } }))["results"][0]["outcome"]).toBe(
        "changed",
      );
      // One the same as Arroxy's is a person's all the same, so it can go.
      yield* write("cli", { limits: { atOnce: own["atOnce"].own } });
      expect((yield* write("cli", { limits: { atOnce: null } }))["results"][0]).toMatchObject({
        outcome: "changed",
        changed: [["limits", "atOnce"]],
      });
      const all = yield* Effect.flip(write("cli", { limits: null }, true));
      expect(JSON.stringify(all)).toContain("limits_never_atomic");
      const reset = { _tag: "reset_arroxy" };
      // An agent's reset has the person's yes to it, so it takes back both, though
      // each is stricter than Arroxy's.
      yield* write("cli", { limits: { atOnce: 1 } });
      const shown = (yield* call("get", { ref: reset }))["revision"];
      yield* Effect.scoped(
        Effect.flatMap(connect(data, "mcp"), (s) =>
          s.call("edit", { batch: [{ ref: reset, patch: { parts: ["settings"], shown } }] }),
        ),
      );
      const setting = { _tag: "setting", key: "other_sites" };
      expect((yield* call("get", { ref: setting }))["userSet"]).not.toBe(true);
      const { atOnce, hour, pause } = yield* gate;
      expect({ atOnce, hour, pause }).toEqual({
        atOnce: shipped["atOnce"],
        hour: shipped["hour"],
        pause: shipped["pause"],
      });
    }),
  );
});

describe("a site that says slow down", () => {
  it.live("holds the site's other steps; Try now lets one through, freeing them all", () =>
    Effect.gen(function* () {
      site.rateLimit(true, 3600);
      const first = yield* add("r1");
      yield* until(first, (r) => holdOf(r)?.["code"] === "cooldown");
      // Another step at the site is held without asking it.
      const second = yield* add("r2");
      const held = yield* until(second, (r) => holdOf(r)?.["code"] === "cooldown");
      expect(holdOf(held)).toMatchObject({
        params: { site: "fixture" },
        passes: { tryNow: true },
      });
      expect(requested("GET /item/r2")).toEqual([]);
      // The site recovered; one trial tells for every step held on it.
      site.rateLimit(false);
      yield* send(actionOf(held, "try_now"));
      expect((yield* done(second))["state"]["_tag"]).toBe("done");
      expect((yield* done(first))["state"]["_tag"]).toBe("done");
      expect(requested("GET /item/r1")).toHaveLength(2);
    }),
  );

  // It leaves the new route in place: the first route's cooldown holds for an hour.
  it.live("moves to a new route at once: a cooldown releases, a running download resumes", () =>
    Effect.gen(function* () {
      const download = yield* add("moving");
      yield* promise(site.stalled("moving"));
      yield* until(
        download,
        (r) => (stepOf(r, "fetch")["progress"]?.["done"] ?? 0) >= (moving.stallAt ?? 0),
      );
      site.rateLimit(true, 3600);
      const limited = yield* add("q1");
      yield* until(limited, (r) => holdOf(r)?.["code"] === "cooldown");
      site.rateLimit(false);
      // Another route to the same proxy: the cooldown was the old route's.
      expect((yield* setting("route", { _tag: "proxy", url: `${site.proxy}/` }))["outcome"]).toBe(
        "changed",
      );
      expect((yield* done(limited))["state"]["_tag"]).toBe("done");
      const moved = yield* done(download);
      expect(moved["state"]["_tag"]).toBe("done");
      expect(requested("GET /item/moving/file")).toEqual([
        "GET /item/moving/file",
        `GET /item/moving/file bytes=${moving.stallAt}-`,
      ]);
      expect(moved["outputs"][0]["files"]).toEqual([path.join(out, "Fixture moving [moving].mp4")]);
    }),
  );
});
