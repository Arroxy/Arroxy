// Makes a queue with work in flight (inFlight.ts) with a release's own core,
// each download brought into its state as a client would, then stops the core
// as Quit does, or kills it, and keeps its database, its unfinished files and a
// note of what a person saw.  Nothing is written by hand.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { startDaemon, stopDaemon } from "./daemon.ts";
import { CUT, hostOf, type InFlight, inFlightSite, LONGEST, toldOf, troubled } from "./inFlight.ts";

type Obj = { readonly [k: string]: any };
// `wait`, or a failure that says `why` once it took 10 seconds.
const within = <A>(why: string, wait: Promise<A>): Promise<A> => {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(why)), 10_000);
  return Promise.race([wait, late.promise]).finally(() => clearTimeout(timer));
};
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The released core that makes a queue. */
export interface Core {
  readonly program: string; // its daemon's script, or a bundle of it
  // Its own client's, which speaks its contract.
  readonly connect: typeof import("@arroxy/client/node/connect").connect;
  readonly stop: typeof import("@arroxy/client/node/connect").stop;
  readonly command: string; // what a person runs to make the queue again
  readonly commit: string;
  readonly migrations: ReadonlyArray<string>; // `InFlight.migrations`
}

/**
 * Brings `version`'s `core` into the state above and keeps it as
 * `<into>/<version>-<how>.db` and its note; `<version>-windows-<how>` on Windows,
 * whose queues name their drive and paths its own way.
 */
export const makeInFlight = async (
  version: string,
  core: Core,
  how: "quit" | "killed",
  into: string,
): Promise<string> => {
  const { connect } = core;
  // Not this user's temp folder, so no per-user path lands in the database.
  const folder = fs.mkdtempSync(
    `${process.platform === "win32" ? "C:\\" : "/tmp/"}arroxy-in-flight-${how}-`,
  );
  const data = path.join(folder, "data");
  const out = path.join(folder, "out");
  const { items, lists } = inFlightSite(false);
  const site = await fixture.start(items, { lists });
  const started = await startDaemon(data, ["--no-tool-search"], core.program);
  try {
    if (started._tag !== "ready") throw new Error(`the core didn't start: ${started._tag}`);
    const call = (method: string, payload: unknown) =>
      Effect.runPromise(
        Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
      ) as Promise<Obj>;
    const edit = async (ref: Obj, patch: Obj) => {
      const [r] = (await call("edit", { batch: [{ ref, patch }] }))["results"];
      if (r.outcome !== "changed") throw new Error(`an edit changed nothing: ${JSON.stringify(r)}`);
    };
    const set = (key: string, value: unknown) => edit({ _tag: "setting", key }, { value });
    const all = async (): Promise<ReadonlyArray<Obj>> =>
      (await call("find", { of: { _tag: "task", where: {} }, page: { limit: 100 } }))["records"];
    const until = async (ref: Obj, ok: (r: Obj) => boolean) => {
      let r: Obj = {};
      for (
        const end = Date.now() + 10_000;
        Date.now() < end;
        await Effect.runPromise(Effect.sleep(30))
      )
        if (ok((r = await call("get", { ref })))) return;
      throw new Error(`${r["input"]?.["url"]} stopped short: ${JSON.stringify(r["state"])}`);
    };
    const state = (s: string) => (r: Obj) => r["state"]["_tag"] === s;
    const waits = (w: string) => (r: Obj) => r["state"]["wait"]?.["_tag"] === w;
    const held = (code: string) => (r: Obj) => r["state"]["wait"]?.["hold"]?.["code"] === code;
    const add = async (url: string, more: Obj = {}, then?: (r: Obj) => boolean): Promise<Obj> => {
      const added = await call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url }],
        ...more,
      });
      const ref = added["tasks"][0]["ref"] as Obj;
      if (then !== undefined) await until(ref, then);
      return ref;
    };
    const link = (id: string) =>
      fixture.link(id, /^[b-h]\d$/.test(id) ? hostOf(id[0]!) : undefined);
    // Stopped partway, with `CUT` bytes on the drive.
    const cut = async (id: string, begin: () => Promise<Obj>) => {
      site.misbehave(`/item/${id}/file`, { _tag: "stall", at: CUT });
      const ref = await begin();
      await within(`the file of ${id} was never asked for`, site.reached(`/item/${id}/file`));
      // None while a work folder goes as this reads it.
      const parts = () => {
        try {
          return (fs.readdirSync(out, { recursive: true }) as Array<string>).filter(
            (f) => f.endsWith(".part") && fs.statSync(path.join(out, f)).size === CUT,
          ).length;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
          return 0;
        }
      };
      const before = cuts;
      for (const end = Date.now() + 10_000; (cuts = parts()) <= before;) {
        if (Date.now() > end) throw new Error(`${id} never had ${CUT} bytes on the drive`);
        await Effect.runPromise(Effect.sleep(30));
      }
      return ref;
    };
    let cuts = 0;

    await set("route", { _tag: "proxy", url: site.proxy });
    await edit({ _tag: "defaults" }, { choices: { folder: out } });
    // One download at a time, so that others wait for their turn; look-ups
    // enough that the lists still read leave some.
    await set("slots.network", 1);
    await set("slots.probe", 8);

    // From 1.4 on, nothing downloads until a person has read what Arroxy is for.
    const had = await add(link("had"), {}, (r) => state("done")(r) || held("terms_unread")(r));
    const read = (await call("get", { ref: had }))["state"]["wait"]?.["hold"]?.["actions"].find(
      (a: Obj) => a["code"] === "understand",
    );
    if (read !== undefined) {
      const { _tag, ...payload } = read["call"];
      await call(_tag, payload);
    }
    await until(had, state("done"));
    const cookie = site.signIn("alice", hostOf("b"));
    await edit(
      { _tag: "signin", site: "fixture-b" },
      { push: { source: "explore", cookies: [cookie] } },
    );
    await add(link("b1"), {}, state("done"));
    await add(link("b4"), { want: "paused" });

    const partway = await cut("cut", () => add(link("cut")));
    await edit(partway, { want: "paused" });
    await until(partway, waits("paused"));
    const count = (fs.readdirSync(out, { recursive: true }) as Array<string>).filter((f) =>
      f.endsWith(".part"),
    ).length;
    // A cancelled or started-over download's file goes, so each counts from here.
    cuts = count;
    const cancelled = await cut("cancelled", () => add(link("cancelled")));
    await edit(cancelled, { want: "cancelled" });
    await until(cancelled, state("cancelled"));
    cuts = count;
    const over = await cut("over", () => add(link("over")));
    await edit(over, { want: "paused" });
    await until(over, waits("paused"));
    await edit(over, { startOver: true });
    cuts = count;
    await cut("mixed3", () => add(fixture.listLink("mixed")));
    // One being saved as `mixed3` begins ends by itself: the rest are in line.
    const mixed = async () =>
      (await all()).filter((r) => /\/item\/mixed/.test(r["input"]["url"]) && !state("done")(r));
    for (const end = Date.now() + 10_000; (await mixed()).filter(state("active")).length > 1;)
      if (Date.now() > end) throw new Error("more than one file of mixed goes on");
    for (const r of await mixed()) await edit(r["ref"], { want: "paused" });

    await add(link("paused"), { want: "paused" });
    await add(link("limited"), { want: "paused", speedLimit: 1_000_000 });
    const later = new Date(Date.now() + 6 * 3_600_000).toISOString();
    await add(link("later"), { schedule: { _tag: "once", at: later } }, held("starts_at"));
    await add(link("gone"), {}, state("failed"));

    await add(link("f1"), {}, held("sign_in"));
    await add(link("e1"), {}, held("sign_in"));
    for (const id of ["d1", "d2"])
      await add(link(id), {}, (r) => r["state"]["wait"]?.["hold"] != null);
    troubled(site, Date.now());
    for (const id of ["c1", "c2", "c3", "b2", "b3"]) await add(link(id), {}, held("cooldown"));
    await add(link("g1"), {}, held("allowance"));
    await add(link("h1"), {}, held("live_processing"));

    await add(link("choose"), { choices: { "*": "ask" } }, waits("question"));
    await add(fixture.listLink("asks"), { choices: { "*": "ask" } }, waits("question"));
    await add(fixture.listLink("held"), { want: "paused" });

    // The one download that runs, and what waits behind it.
    cuts = count + 1;
    await cut("half3", () => add(fixture.listLink("half")));
    for (const id of ["turn1", "turn2"]) await add(link(id), {}, held("slot"));
    await add(fixture.listLink("pages"));
    await within("the later pages of pages were never asked for", site.held("pages"));
    await add(fixture.listLink("judge"), { choices: { "filter.duration": { max: LONGEST } } });
    await within("judge1 was never looked up", site.held("judge1"));

    const records = await all();
    if (!records.some((r) => toldOf(r).speedLimit === 1_000_000))
      throw new Error("no download has the speed limit it was given");
    const settings = (
      await call("find", { of: { _tag: "setting", where: {} }, page: { limit: 200 } })
    )["records"] as ReadonlyArray<Obj>;
    const saved = Date.now();
    if (site.denied.length > 0) throw new Error(`it reached for ${site.denied.join(", ")}`);
    if (how === "quit") {
      // By a client's own stop: `stopDaemon` would kill one that doesn't answer.
      await Effect.runPromise(core.stop(data, "cli"));
    } else process.kill(started.pid, "SIGKILL");
    for (const end = Date.now() + 10_000; runs(started.pid);) {
      if (Date.now() > end) throw new Error("the core didn't end");
      await Effect.runPromise(Effect.sleep(20));
    }

    const to = path.join(
      into,
      `${version}${process.platform === "win32" ? "-windows" : ""}-${how}`,
    );
    fs.mkdirSync(into, { recursive: true });
    // What its log still holds is read with it.  Windows holds a killed
    // core's files for a moment more, some 80 ms, and fails each read of them.
    for (const end = Date.now() + 10_000; ;) {
      const db = new DatabaseSync(path.join(data, "arroxy.db"));
      try {
        db.exec(`VACUUM INTO '${to}.new.db'`);
        break;
      } catch (e) {
        if (Date.now() > end) throw e;
      } finally {
        db.close();
      }
      fs.rmSync(`${to}.new.db`, { force: true });
      await Effect.runPromise(Effect.sleep(100));
    }
    fs.renameSync(`${to}.new.db`, `${to}.db`);
    const byId = new Map(records.map((r) => [r["ref"]["id"] as string, toldOf(r)]));
    const files = (fs.readdirSync(out, { recursive: true }) as Array<string>)
      .filter((f) => fs.statSync(path.join(out, f)).isFile())
      .toSorted()
      .map((f) => {
        const size = fs.statSync(path.join(out, f)).size;
        if (/\.(json|etag|m3u)$/.test(f))
          return { path: f, text: fs.readFileSync(path.join(out, f), "utf8") };
        const of = /\.arroxy-(t_\w+)/.exec(f)?.[1];
        const item =
          of === undefined ? /\[(\w+)\]/.exec(f)?.[1] : byId.get(of)?.link.split("/").at(-1);
        if (item === undefined) throw new Error(`whose file is ${f}?`);
        return { path: f, item, bytes: size };
      });
    const note: InFlight = {
      provenance: `captured: Arroxy ${version}'s core at commit ${core.commit}, ${new Date(saved).toISOString().slice(0, 10)}, by \`${core.command}\`, every download made through its contract against the fixture site; the core ${how === "quit" ? "stopped as Quit stops it" : "killed"}, its database written out by VACUUM`,
      saved,
      migrations: core.migrations,
      proxy: site.proxy,
      folder,
      cookie: cookie.value,
      tasks: [...byId.values()],
      settings: Object.fromEntries(
        settings
          .filter((r) => r["userSet"] === true)
          .map((r) => [r["ref"]["key"], r["spec"]["value"]]),
      ),
      files,
    };
    fs.writeFileSync(`${to}.json`, `${JSON.stringify(note, null, 2)}\n`);
    return `Saved ${to}.db: ${records.length} downloads and lists`;
  } finally {
    await stopDaemon(data);
    await site.close();
    try {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      // Said, never thrown: it would hide why a queue wasn't saved.
      process.stderr.write(`${folder} is still there: ${String(e)}\n`);
    }
  }
};
