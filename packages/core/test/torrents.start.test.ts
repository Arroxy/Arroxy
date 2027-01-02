// Torrents as the daemon starts them (torrents/start.ts): what the person set and
// where the computer goes out reach the one program, with real settings and a real
// database, and a Host and a program of the test's own.

import { expect, it, test } from "@effect/vitest";
import { Clock, Deferred, Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { offInRelease } from "@arroxy/contract/areas";

import type { Route } from "@arroxy/engine/values";

import { migrations } from "../src/db.ts";

import { type Change, isBehind } from "../src/hub.ts";

import { torrents } from "../src/migrations/torrents.ts";

import { FIRST_SAFE, isSafe, wayOf } from "../src/torrents/start.ts";

import { given, good, quiet, runs, setup, some, until } from "./torrents.lab.ts";

test("no release has torrents before the program they need is out", () => {
  expect(FIRST_SAFE !== undefined || offInRelease.includes("torrents")).toBe(true);
});

test("a release that has torrents makes their tables", () => {
  // Bug: a release ran all tables or none of those that came after the first area it turned off.
  expect(offInRelease.includes("torrents") || migrations.includes(torrents)).toBe(true);
});

test("a program older than the first safe one isn't run", () => {
  for (const [version, safe] of [
    ["3.1.5", false],
    ["3.1.6", true],
    ["3.1.10", true],
    ["3.2.0", true],
    ["2.9.9", false],
    ["4.0.0", true],
    ["3.1.6-2", true],
    ["3.1.6-rc1", false],
    ["4.0", false],
  ] as const)
    expect(isSafe(version, "3.1.6"), version).toBe(safe);
  // Arroxy's own build of a release that isn't safe as it came.
  expect(isSafe("3.1.5", "3.1.5-2")).toBe(false);
  expect(isSafe("3.1.5-2", "3.1.5-2")).toBe(true);
});

test("the way out is the person's, or there is none", () => {
  const any = { _tag: "any_connection" } as const;
  const vpn = { _tag: "one_connection", name: "Home VPN" } as const;
  const direct: Route = { _tag: "direct" };
  const by = (url: string): Route => ({ _tag: "proxy", url });
  const only = { _tag: "only", connection: "Home VPN" };
  for (const [connection, proxy, route, way] of [
    [any, "arroxys", direct, { _tag: "any" }],
    [vpn, "arroxys", direct, only],
    [any, "arroxys", by("socks5://p.test:1080"), { _tag: "socks5", url: "socks5://p.test:1080" }],
    [any, "arroxys", by("socks5h://p.test:1080"), { _tag: "socks5", url: "socks5h://p.test:1080" }],
    [vpn, "arroxys", by("socks5://p.test:1080"), "proxy_and_connection"],
    [any, "arroxys", by("http://p.test:8080"), "proxy_kind"],
    [any, "arroxys", by("socks4://p.test:1080"), "proxy_kind"],
    [vpn, "arroxys", by("http://p.test:8080"), "proxy_kind"],
    [any, "arroxys", by(""), "unread"],
    [any, "none", by("http://p.test:8080"), { _tag: "any" }],
    [vpn, "none", by("socks5://p.test:1080"), only],
  ] as const)
    expect(wayOf(connection, proxy, route)).toEqual(way);
});

it.effect("the program gets what the person set, and a change as it runs", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    yield* lab.set("incoming_port", 50_000);
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    // The home network is left alone until the person asks for it.
    expect(yield* given(lab)).toMatchObject({ port: 50_000, homeNetwork: false, dht: true });
    expect(yield* given(lab)).not.toHaveProperty("down");
    yield* lab.set("torrents.dht", false);
    yield* lab.set("torrents.up", 70_000);
    yield* lab.set("torrents.blocked", ["203.0.113.0/24"]);
    expect(yield* given(lab)).toMatchObject({
      dht: false,
      up: 70_000,
      blocked: ["203.0.113.0/24"],
    });
    expect(lab.fake.opens()).toBe(1);
    good(lab);
  }),
);

it.effect("another way out ends what runs before anything goes by it, and none stops all", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    const vpn = { _tag: "one_connection", name: "Home VPN" };
    yield* lab.set("torrents.connection", vpn);
    yield* until("opened anew", () => lab.fake.opens() === 2);
    yield* runs(lab, id);
    expect(lab.fake.opened.map((o) => o.way)).toEqual([
      { _tag: "any" },
      { _tag: "only", connection: "Home VPN" },
    ]);
    // This computer's proxy comes on, of a kind something would go around.
    lab.world.computer = "http://p.test:8080";
    yield* TestClock.adjust("6 seconds"); // past what was read before
    yield* lab.started.routeChanged;
    yield* until("ended", () => lab.fake.calls.size === 0 && lab.fake.log.at(-1) === "close");
    expect(yield* lab.started.noWay).toBe("proxy_kind");
    yield* until("says so", () =>
      Effect.map(lab.started.torrents.get(id), (t) => t?.needs?.code === "way"),
    );
    expect(lab.fake.opens()).toBe(2);
    // The same way said twice ends nothing.
    lab.world.computer = "";
    yield* TestClock.adjust("6 seconds"); // past what was read before
    yield* lab.started.routeChanged;
    yield* runs(lab, id);
    yield* lab.started.routeChanged;
    expect(lab.fake.opens()).toBe(3);
    expect(lab.fake.calls.size).toBe(1);
    expect(yield* lab.started.noWay).toBeUndefined();
    good(lab);
  }),
);

it.effect(
  "torrents wait while their program is set up, and go by a newer one once it is there",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      lab.world.tool = undefined;
      const id = yield* lab.add("one");
      yield* until("begun", () => lab.started.torrents.now(id)._tag === "running");
      expect(lab.fake.opens()).toBe(0);
      expect((yield* lab.started.torrents.get(id))?.needs).toBeUndefined();
      lab.world.tool = "3.1.6";
      yield* lab.started.toolReplaced;
      yield* runs(lab, id);
      lab.world.tool = "3.1.7";
      yield* lab.started.toolReplaced;
      yield* until("opened anew", () => lab.fake.opens() === 2);
      yield* runs(lab, id);
      // Each is kept on the disk for as long as it runs, and no longer.
      expect(lab.world.used).toEqual(["3.1.6", "-3.1.6", "3.1.7"]);
      yield* lab.stop;
      expect(lab.world.used.at(-1)).toBe("-3.1.7");
      good(lab);
    }),
);

it.effect("torrents share the one speed limit with the downloads, and give their part back", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.world.limit = 1_000_000;
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    yield* until("limited", () => Effect.map(given(lab), (s) => s.down === 1_000_000));
    // A download comes: they are two.
    const other = yield* lab.shares.join;
    yield* other.used({ bytes: 0, waited: true });
    yield* lab.fake.calls.get(id)!.tell({ down: 1_000_000 });
    for (let i = 0; i < 12; i++) {
      yield* other.used({ bytes: 500_000, waited: true });
      yield* TestClock.adjust("1 second");
    }
    yield* until("halved", () => Effect.map(given(lab), (s) => (s.down ?? Infinity) < 700_000));
    expect((yield* given(lab)).down).toBeGreaterThan(400_000);
    // They use little: the download gets what they leave.
    yield* lab.fake.calls.get(id)!.tell({ down: 50_000 });
    for (let i = 0; i < 12; i++) {
      yield* other.used({ bytes: 800_000, waited: true });
      yield* TestClock.adjust("1 second");
    }
    expect(yield* other.rate.get).toBeGreaterThan(700_000);
    // Their own limit holds where it is lower.
    yield* lab.set("torrents.down", 1000);
    expect(yield* given(lab)).toMatchObject({ down: 1000 });
    yield* lab.started.torrents.pause([id]);
    yield* until("paused", () => lab.fake.calls.size === 0);
    yield* lab.set("torrents.down", null);
    yield* until("no part", () => Effect.map(given(lab), (s) => s.down === undefined));
    // All of it is the download's again.
    for (let i = 0; i < 6; i++) {
      yield* other.used({ bytes: 900_000, waited: true });
      yield* TestClock.adjust("1 second");
    }
    expect(yield* other.rate.get).toBe(1_000_000);
    yield* other.leave;
    good(lab);
  }),
);

it.effect("the queue's record hears when torrents begin and end to download, by the setting", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const heard: Array<Change["type"]> = [];
    const log = yield* lab.hub.since(lab.hub.current());
    yield* Effect.forkScoped(
      Stream.runForEach(log!, (e) =>
        Effect.sync(() => void (isBehind(e) ? undefined : heard.push(e.change.type))),
      ),
    );
    const queue = Effect.gen(function* () {
      yield* TestClock.adjust("1 second");
      yield* until("told", () => heard.includes("queue"));
      heard.length = 0;
    });
    expect(lab.started.goesOn()).toEqual({ running: [], downloading: 0, awake: false });
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    yield* queue;
    expect(lab.started.goesOn()).toEqual({ running: [id], downloading: 1, awake: true });
    yield* lab.set("torrents.awake_downloading", false);
    yield* queue;
    expect(lab.started.goesOn().awake).toBe(false);
    yield* lab.started.torrents.pause([id]);
    yield* until("paused", () => lab.fake.calls.size === 0);
    yield* queue;
    expect(lab.started.goesOn()).toEqual({ running: [], downloading: 0, awake: false });
    // Once for many that change one after another, and never for what says the same.
    const many = yield* Effect.forEach(["a", "b", "c"], lab.add);
    yield* until("three run", () => lab.fake.calls.size === 3);
    yield* queue;
    for (const [i, one] of many.slice(1).entries()) {
      yield* lab.started.torrents.pause([one]);
      yield* until("paused", () => lab.fake.calls.size === 2 - i);
      yield* Effect.forEach(Array.from({ length: 10 }), () => quiet);
    }
    yield* TestClock.adjust("1 second");
    yield* Effect.forEach(Array.from({ length: 10 }), () => quiet);
    expect(heard.filter((t) => t === "queue")).toHaveLength(1);
    yield* lab.started.torrents.tune(many[0]!, { up: 5000 });
    yield* TestClock.adjust("1 second");
    yield* quiet;
    expect(heard.filter((t) => t === "queue")).toHaveLength(1);
  }),
);

it.effect("a proxy the computer begins to use is gone by, though nobody tells of it", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    lab.world.computer = "socks5://p.test:1080";
    for (let i = 0; i < 4; i++) {
      yield* TestClock.adjust("5 seconds");
      yield* quiet;
    }
    yield* until("opened anew", () => lab.fake.opens() === 2);
    expect(lab.fake.opened[1]!.way).toEqual({ _tag: "socks5", url: "socks5://p.test:1080" });
    yield* runs(lab, id);
    good(lab);
  }),
);

it.effect("what goes by a way that was picked only for a moment is ended too", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const vpn = { _tag: "one_connection", name: "Home VPN" };
    yield* lab.set("torrents.connection", vpn);
    yield* Effect.forEach(Array.from({ length: 20 }), () => quiet); // it is heard of
    // One starts between the write and its news, and the person takes it back.
    yield* lab.store("torrents.connection", { _tag: "any_connection" });
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    yield* lab.store("torrents.connection", vpn);
    yield* lab.started.settingsChanged;
    yield* until("opened anew", () => lab.fake.opens() === 2);
    expect(lab.fake.opened.at(-1)!.way).toEqual({ _tag: "only", connection: "Home VPN" });
    yield* runs(lab, id);
    good(lab);
  }),
);

it.effect(
  "settings that can't be read keep nothing on the old way, and the way's own end all",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const id = yield* lab.add("one");
      yield* runs(lab, id);
      lab.world.broken = "torrents.spare";
      yield* lab.set("torrents.connection", { _tag: "one_connection", name: "Home VPN" });
      yield* until("opened anew", () => lab.fake.opens() === 2);
      yield* runs(lab, id);
      lab.world.broken = "torrents.connection";
      yield* lab.started.routeChanged;
      yield* until("ended", () => lab.fake.calls.size === 0);
      expect(yield* lab.started.noWay).toBe("unread");
      expect(lab.fake.opens()).toBe(2);
      good(lab);
    }),
);

for (const [tool, hold] of [
  ["3.1.5", ""],
  [undefined, "no_connection"],
] as const)
  it.effect(`nothing runs without a program that may, and it says so: ${tool ?? hold}`, () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      Object.assign(lab.world, { tool, hold });
      const id = yield* lab.add("one");
      const needs = Effect.map(lab.started.torrents.get(id), (t) => t?.needs?.code);
      yield* until("says so", () => Effect.map(needs, (n) => n === "tool"));
      yield* until("due", () => lab.started.goesOn().downloading === 1);
      // It is still to come, and keeps nobody awake or from quitting.
      expect(lab.started.goesOn()).toEqual({ running: [], downloading: 1, awake: false });
      expect(lab.fake.opens()).toBe(0);
      // For an hour: one that waits longer holds up no sleep.
      const from = yield* Clock.currentTimeMillis;
      const passed = Effect.map(Clock.currentTimeMillis, (at) => (at - from) / 60_000);
      while (lab.started.goesOn().downloading > 0 && (yield* passed) < 120) {
        yield* TestClock.adjust("31 seconds");
        // Tried by now, and told when next: a busy computer takes longer over it.
        const at = (yield* Clock.currentTimeMillis) * 1000;
        yield* until("tried again", () =>
          Effect.map(lab.started.torrents.get(id), (t) => (t?.needs?.until ?? 0) > at),
        );
        yield* quiet;
      }
      expect(yield* passed).toBeGreaterThan(55);
      expect(yield* passed).toBeLessThan(65);
      lab.world.tool = "3.1.6";
      yield* TestClock.adjust("31 seconds");
      yield* runs(lab, id);
      good(lab);
    }),
  );

it.effect("a change is followed after an error that nobody foresaw", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    lab.world.fails = true;
    yield* lab.started.toolReplaced;
    yield* some;
    lab.world.fails = false;
    yield* lab.set("torrents.connection", { _tag: "one_connection", name: "Home VPN" });
    yield* until("opened anew", () => lab.fake.opens() === 2);
    yield* runs(lab, id);
    expect(lab.fake.opened[1]!.way).toEqual({ _tag: "only", connection: "Home VPN" });
    good(lab);
  }),
);

it.effect(
  "a way that is picked while the program is being opened by another is gone by at once",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const vpn = { _tag: "one_connection", name: "Home VPN" };
      yield* lab.set("torrents.connection", vpn);
      yield* some;
      yield* lab.store("torrents.connection", { _tag: "any_connection" });
      // It has read that, and waits for the route, as the person takes it back.
      const [asked, goOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      lab.world.slowly = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(goOn));
      const id = yield* lab.add("one");
      yield* Deferred.await(asked);
      yield* lab.set("torrents.connection", vpn);
      yield* some;
      yield* Deferred.succeed(goOn, undefined);
      const last = () => lab.fake.opened.at(-1)?.way;
      yield* until("by the one picked", () => last()?._tag === "only");
      expect(last()).toEqual({ _tag: "only", connection: "Home VPN" });
      yield* runs(lab, id);
      good(lab);
    }),
);

it.effect("a setting that couldn't be read is taken up at the next look", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const id = yield* lab.add("one");
    yield* runs(lab, id);
    lab.world.broken = "torrents.spare";
    yield* lab.set("torrents.blocked", ["203.0.113.0/24"]);
    yield* some;
    lab.world.broken = undefined;
    yield* TestClock.adjust("20 seconds");
    yield* until("blocked", () => Effect.map(given(lab), (x) => x.blocked.length === 1));
    expect((yield* given(lab)).blocked).toEqual(["203.0.113.0/24"]);
    good(lab);
  }),
);
