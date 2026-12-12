import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { RefReport } from "@arroxy/contract/calls";
import { decodeStrict } from "@arroxy/contract/decode";
import { AnyRecord, strayActions } from "@arroxy/contract/records";
import type { HotkeyOs } from "@arroxy/contract/writes";
import { expect, it } from "@effect/vitest";
import { Effect, Result, Stream } from "effect";
import { openDatabase } from "../src/db.ts";
import { makeHub } from "../src/hub.ts";
import { between } from "../src/order.ts";
import { cachedComputerProxy, type ComputerProxy, FRESH } from "../src/computerProxy.ts";
import type { Micros } from "../src/time.ts";
import { siteOfWord, siteRules } from "../src/sites.ts";
import {
  applyPatch,
  builtIns,
  type Item,
  makeSettings,
  notBuiltSettings,
  type Obj,
  type Report,
  resolveProfile,
  settingKeys,
  type Written,
} from "../src/settings.ts";

// Settings on a real database in a temp data folder, its migration run, the
// hub's events recorded.  Writes go through `write` and `remove` as the
// front sends them, each at its own stamp time.
// `os`: the computer whose keys a device's shortcut may take,
// another than macOS or Windows unless a test says.
const setupOn = (
  hotkeyOs: HotkeyOs,
  reportsOnByDefault?: () => boolean,
  siteKeyChanged?: (site: string) => Effect.Effect<void>,
  computer: { proxy: ComputerProxy } = { proxy: { _tag: "none" } },
  follow?: Pick<Parameters<typeof makeSettings>[2] & object, "computerProxy" | "routeChanged">,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-settings-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const rules = siteRules({ fixture: false });
    const settings = makeSettings(db.sql, hub, {
      os: hotkeyOs,
      sites: { of: (w) => siteOfWord(rules, w), hostsOf: rules.hostsOf },
      ...(reportsOnByDefault === undefined ? {} : { usageReportsOnByDefault: reportsOnByDefault }),
      ...(siteKeyChanged === undefined ? {} : { siteKeyChanged }),
      computerProxy: () => Effect.sync(() => computer.proxy),
      ...follow,
    });
    const device = yield* settings.thisDevice;
    let clock = 1_000_000;
    const who = { device, client: "renderer" };
    const opts = (more: { dryRun?: boolean; atomic?: boolean } = {}) => ({
      dryRun: more.dryRun ?? false,
      ...(more.atomic === undefined ? {} : { atomic: more.atomic }),
      who,
      at: (clock += 1_000_000),
    });
    const write = (items: ReadonlyArray<Item>, more?: { dryRun?: boolean; atomic?: boolean }) =>
      settings.write(items, opts(more));
    const done = (w: Written): ReadonlyArray<Report> => {
      if (w._tag !== "done") throw new Error(`not done: ${JSON.stringify(w)}`);
      for (const r of w.results) expect(Result.isSuccess(decodeStrict(RefReport, r))).toBe(true);
      return w.results;
    };
    const one = (items: ReadonlyArray<Item>, more?: { dryRun?: boolean; atomic?: boolean }) =>
      Effect.map(write(items, more), (w) => done(w)[0]!);
    const profile = (key: string, patch: object, revision?: string, copied?: object) =>
      one([
        {
          ref: { _tag: "profile", key },
          patch: patch as never,
          ...(revision === undefined ? {} : { revision }),
          ...(copied === undefined ? {} : { copied: copied as never }),
        },
      ]);
    const remove = (key: string, revision?: string) =>
      Effect.map(
        settings.remove(
          [{ ref: { _tag: "profile", key }, ...(revision === undefined ? {} : { revision }) }],
          opts(),
        ),
        (w) => done(w)[0]!,
      );
    const site = (word: string, profile: string | null, revision?: string) =>
      one([
        {
          ref: { _tag: "site", site: word },
          patch: { profile },
          ...(revision === undefined ? {} : { revision }),
        } as never,
      ]);
    const siteRecord = (key: string) =>
      Effect.map(settings.siteRecord(key), (r) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
        return r!;
      });
    const setActive = (key: string, revision?: string) =>
      one([
        {
          ref: { _tag: "device", id: device },
          patch: { activeProfile: key },
          ...(revision === undefined ? {} : { revision }),
        },
      ]);
    const record = (key: string) =>
      Effect.map(settings.profileRecord(key), (r) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
        return r!;
      });
    const group = (key: string | undefined, patch: object, revision?: string) =>
      one([
        {
          ref: key === undefined ? { _tag: "profile_group" } : { _tag: "profile_group", key },
          patch: patch as never,
          ...(revision === undefined ? {} : { revision }),
        },
      ]);
    const groupRecord = (key: string) =>
      Effect.map(settings.groupRecord(key), (r) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
        return r!;
      });
    const removeGroup = (key: string, revision?: string) =>
      Effect.map(
        settings.remove(
          [
            {
              ref: { _tag: "profile_group", key },
              ...(revision === undefined ? {} : { revision }),
            },
          ],
          opts(),
        ),
        (w) => done(w)[0]!,
      );
    // The groups in order, each as `key name`.
    const groups = () =>
      Effect.gen(function* () {
        const out: Array<string> = [];
        for (const { key } of yield* settings.groupPlaces())
          out.push(`${key} ${(yield* groupRecord(key)).message}`);
        return out;
      });
    const setting = (key: Parameters<typeof settings.settingRecord>[0]) =>
      Effect.map(settings.settingRecord(key), (r) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
        return r;
      });
    // Runs an action's call the way a client forwards it: unread.
    const run = (action: unknown) => {
      const call = (
        action as { call: { _tag: string; batch: ReadonlyArray<Item>; atomic?: boolean } }
      ).call;
      return call._tag === "edit"
        ? Effect.map(
            write(call.batch, call.atomic === undefined ? undefined : { atomic: call.atomic }),
            done,
          )
        : Effect.map(settings.remove(call.batch, opts()), done);
    };
    return {
      settings,
      device,
      write,
      one,
      profile,
      remove,
      site,
      siteRecord,
      setActive,
      record,
      group,
      groupRecord,
      removeGroup,
      groups,
      setting,
      run,
      hub,
      sql: db.sql,
    };
  });
const setup = setupOn("other");

const keys = (r: { layer: object }) => Object.keys(r.layer).sort();

// A profile record's Make this your default actions, with their rows.
interface Offered {
  readonly params?: Record<string, unknown>;
  readonly changes?: ReadonlyArray<{
    choice: string;
    before?: unknown;
    after: unknown;
    stays?: string;
  }>;
  readonly call?: unknown;
}
const makeDefaults = (r: { actions: ReadonlyArray<Record<string, unknown>> }) =>
  r.actions.filter((a) => a["code"] === "make_default") as ReadonlyArray<Offered>;

it("between always finds a key strictly between two others", () => {
  let lo = "";
  let hi: string | undefined;
  const seen: Array<string> = [];
  for (let i = 0; i < 200; i++) {
    const k = between(lo, hi);
    expect(k > lo).toBe(true);
    expect(hi === undefined || k < hi).toBe(true);
    expect(k.endsWith("0")).toBe(false);
    seen.push(k);
    if (i % 2 === 0) hi = k;
    else lo = k;
  }
  expect(new Set(seen).size).toBe(seen.length);
});

it("refuses a key between two that aren't in order", () => {
  expect(() => between("b", "a")).toThrow("no key between b and a");
  expect(() => between("a", "a")).toThrow("no key between a and a");
});

// Bug: each place beside the same neighbour grew the key, without bound.
it.effect("keeps order keys short, writing them all evenly again when one grows long", () =>
  Effect.gen(function* () {
    const { settings, profile, one } = yield* setup;
    yield* profile("a", { new: true, name: "A" });
    yield* profile("b", { new: true, name: "B" });
    // One batch applies its items in order in one transaction, so 150 places
    // after the same profile cost one commit.
    const placed: Array<string> = [];
    const items: Array<Item> = [];
    for (let i = 0; i < 150; i++) {
      items.push({
        ref: { _tag: "profile", key: `p${i}` },
        patch: { new: true, name: `P${i}`, place: { after: "a" } },
      });
      placed.unshift(`p${i}`);
    }
    yield* one(items);
    expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["a", ...placed, "b"]);
    const all = yield* settings.profileKeys({ state: ["active", "removed"] });
    const ords = yield* Effect.forEach(all, (k) =>
      Effect.map(settings.profileRecord(k), (r) => r!.order),
    );
    for (const o of ords) expect(o.length).toBeLessThanOrEqual(24);
    for (let i = 1; i < ords.length; i++) expect(ords[i]! > ords[i - 1]!).toBe(true);
  }),
);

it.effect("numbers versions from one sequence across layers, only when choices change", () =>
  Effect.gen(function* () {
    const { settings, profile, one } = yield* setup;
    expect(yield* settings.currentPin).toBe(0);
    const made = yield* profile("mine", { new: true, name: "Mine", choices: { kind: "audio" } });
    expect(made.outcome).toBe("created");
    expect(yield* settings.currentPin).toBe(1);
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Videos" } } }]);
    yield* one([
      { ref: { _tag: "defaults", libraryType: "music" }, patch: { choices: { folder: "~/M" } } },
    ]);
    expect(yield* settings.currentPin).toBe(3);
    // An equal value makes no version; a rename, an icon or a place bumps
    // only the revision.
    const same = yield* profile("mine", { choices: { kind: "audio" } });
    expect(same.outcome).toBe("unchanged");
    const renamed = yield* profile("mine", { name: "Mine 2", icon: "music", place: "first" });
    expect(renamed.outcome).toBe("changed");
    expect(Number(renamed.revision)).toBe(Number(made.revision) + 1);
    expect(yield* settings.currentPin).toBe(3);
    yield* profile("mine", { choices: { kind: "video" } });
    expect(yield* settings.currentPin).toBe(4);
    const rec = yield* settings.profileRecord("mine");
    expect(rec?.version.seq).toBe(4);
    expect((yield* settings.defaultsRecord("music")).version.seq).toBe(3);
  }),
);

it.effect("reads each layer at its latest version at or below the pin", () =>
  Effect.gen(function* () {
    const { settings, profile, one } = yield* setup;
    yield* profile("mine", { new: true, name: "Mine", choices: { kind: "audio" } }); // 1
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/A" } } }]); // 2
    yield* profile("mine", { choices: { kind: "video", "quality.height": 720 } }); // 3
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/B" } } }]); // 4
    yield* one([
      { ref: { _tag: "defaults", libraryType: "music" }, patch: { choices: { kind: "audio" } } },
    ]); // 5

    const at1 = yield* settings.layers("mine", 1);
    expect(at1.profile?.values).toEqual({ kind: "audio" });
    expect(at1.defaults).toBeUndefined();
    expect(at1.types).toEqual({});
    const at3 = yield* settings.layers("mine", 3);
    expect(at3.profile?.values).toEqual({ kind: "video", "quality.height": 720 });
    expect(at3.defaults).toEqual({ folder: "~/A" });
    const at5 = yield* settings.layers("mine", 5);
    expect(at5.defaults).toEqual({ folder: "~/B" });
    expect(at5.types).toEqual({ music: { kind: "audio" } });
    expect(yield* settings.layers(null, 5)).toEqual({
      defaults: { folder: "~/B" },
      types: { music: { kind: "audio" } },
    });

    // Older versions: which layers a pin reads below their latest.
    expect(yield* settings.newer("mine", 2)).toEqual([
      { layer: "defaults", read: 2, latest: 4 },
      { layer: "type_defaults", libraryType: "music", read: 0, latest: 5 },
      { layer: "profile", profile: "mine", read: 1, latest: 3 },
    ]);
    expect(yield* settings.newer("mine", 5)).toEqual([]);
    expect(yield* settings.newest("mine")).toBe(5);
    expect(yield* settings.used("mine", 2)).toEqual({ key: "mine", version: 1, state: "active" });
  }),
);

// One test per seed: each opens its own database, and four in one test came
// close to vitest's limit on a runner whose disk syncs slowly.
it.each([1, 2, 3, 4])(
  "reads every layer at its latest version at or below any pin, by property, seed %i",
  (seed) =>
    Effect.gen(function* () {
      // mulberry32: a small seeded generator, so a failure replays from its seed.
      const rng = (seed: number) => () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const pools: { readonly [k: string]: ReadonlyArray<unknown> } = {
        "quality.height": [480, 720, 1080, null],
        folder: ["~/a", "~/b", null],
        kind: ["audio", "video", null],
      };
      const shipped = ["builtin.720p", "builtin.audio"];
      const types = ["music", "shows"];
      {
        const r = rng(seed);
        const one_ = <A>(xs: ReadonlyArray<A>) => xs[Math.floor(r() * xs.length)]!;
        const patch = () => {
          const o: Record<string, unknown> = {};
          for (const [k, vs] of Object.entries(pools)) if (r() < 0.5) o[k] = one_(vs);
          return o;
        };
        const { settings, one } = yield* setup;
        // Each layer's versions as the model keeps them: its sequence and choices.
        const versions = new Map<string, Array<{ seq: number; choices: Obj }>>();
        const latest = (layer: string) => versions.get(layer)?.at(-1)?.choices ?? {};
        const users: Array<string> = [];
        for (let step = 0; step < 24; step++) {
          const x = r();
          const choices = patch();
          let layer: string;
          let item: Item;
          if (x < 0.2 || users.length === 0) {
            const key = `u${users.length}`;
            users.push(key);
            layer = `profile:${key}`;
            item = { ref: { _tag: "profile", key }, patch: { new: true, name: key, choices } };
          } else if (x < 0.45) {
            const key = one_(r() < 0.5 ? users : shipped);
            layer = `profile:${key}`;
            item = { ref: { _tag: "profile", key }, patch: { choices } };
          } else if (x < 0.7) {
            layer = "defaults";
            item = { ref: { _tag: "defaults" }, patch: { choices } };
          } else {
            const type = one_(types);
            layer = `defaults:${type}`;
            item = { ref: { _tag: "defaults", libraryType: type }, patch: { choices } };
          }
          const before = yield* settings.currentPin;
          const creating = item.patch["new"] === true;
          const after = applyPatch(creating ? {} : latest(layer), choices);
          yield* one([item]);
          const seq = yield* settings.currentPin;
          // Creating a profile always makes its first version.
          expect(seq > before || !creating, `seed ${seed}, step ${step}`).toBe(true);
          if (seq > before)
            versions.set(layer, [...(versions.get(layer) ?? []), { seq, choices: after }]);
        }
        const current = yield* settings.currentPin;
        // The version a pin reads: its latest at or below the pin, a user's
        // profile made later at its first.
        const at = (layer: string, pin: number, floored: boolean) => {
          const vs = versions.get(layer) ?? [];
          return (vs.filter((v) => v.seq <= pin).at(-1) ?? (floored ? vs[0] : undefined))?.choices;
        };
        for (let pin = 0; pin <= current; pin++)
          for (const key of [null, ...users, ...shipped]) {
            const why = `seed ${seed}, pin ${pin}, ${key}`;
            const defaults = at("defaults", pin, false) ?? {};
            const byType = Object.fromEntries(
              types.flatMap((t) => {
                const c = at(`defaults:${t}`, pin, false) ?? {};
                return Object.keys(c).length === 0 ? [] : [[t, c]];
              }),
            );
            const user = (k: string) => at(`profile:${k}`, pin, users.includes(k)) ?? {};
            expect(yield* settings.layers(key, pin), why).toEqual({
              ...(key === null ? {} : { profile: resolveProfile(builtIns.get(key), user(key)) }),
              ...(Object.keys(defaults).length === 0 ? {} : { defaults }),
              types: byType,
            });
          }
      }
    }).pipe(Effect.scoped, Effect.runPromise),
);

it.effect(
  "floors a pin below a user profile's first version; built-ins and defaults read empty",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one } = yield* setup;
      yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/A" } } }]); // 1
      yield* profile("later", { new: true, name: "Later", choices: { kind: "audio" } }); // 2
      yield* profile("builtin.1080p", { choices: { "container.video": "mp4" } }); // 3
      // A user's profile made after the pin reads its first version.
      expect((yield* settings.layers("later", 0)).profile?.values).toEqual({ kind: "audio" });
      expect(yield* settings.used("later", 0)).toMatchObject({ version: 2 });
      // A built-in's first edit, like the defaults' first, never reaches an
      // older pin: below it the user layer is empty.
      expect((yield* settings.layers("builtin.1080p", 2)).profile?.values).toEqual({
        kind: "video",
        "quality.height": 1080,
      });
      expect((yield* settings.layers("builtin.1080p", 0)).defaults).toBeUndefined();
      expect(yield* settings.used("builtin.1080p", 2)).toMatchObject({ version: 0 });
    }),
);

// An older core's `compatible`, which an agent may still send, is H.264
// with Convert on wherever a profile or the defaults hold it.
it.effect(
  "reads a stored quality.codec compatible back as H.264 with Convert on in a profile's record and the defaults', so Make this your default compares and shows those values, and an edit of another choice keeps it stored as it was for the planner to read",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one, record } = yield* setup;
      yield* profile("mine", {
        new: true,
        name: "Mine",
        choices: { "quality.codec": "compatible" },
      });
      yield* profile("av1", { new: true, name: "AV1", choices: { "quality.codec": "av1" } });
      yield* one([
        { ref: { _tag: "defaults" }, patch: { choices: { "quality.codec": "compatible" } } },
      ]);
      const read = { "quality.codec": "h264", "convert.missing": true };
      expect((yield* record("mine")).spec.choices).toEqual(read);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual(read);
      // Your defaults hold what the profile gives, and what the TV built-in
      // gives for the codec and Convert, so neither offers those rows.
      expect(makeDefaults(yield* record("mine"))).toEqual([]);
      expect(
        makeDefaults(yield* record("builtin.tv_1080p"))
          .filter((a) => a.params?.["choice"] !== undefined)
          .map((a) => a.params?.["choice"])
          .sort(),
      ).toEqual(["container.video", "kind", "quality.height"]);
      // A row's before is your defaults' value as read, never the old one;
      // a codec named above it meant that codec, unconverted.
      expect(
        makeDefaults(yield* record("av1")).find((a) => a.params?.["choice"] === undefined)!.changes,
      ).toEqual([
        { choice: "quality.codec", before: { value: "h264", source: "set" }, after: "av1" },
        { choice: "convert.missing", before: { value: true, source: "set" }, after: false },
      ]);
      // An edit of another choice writes the stored value back as it was,
      // for the planner to read in its layers' order.
      yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { "embed.chapters": false } } }]);
      yield* profile("mine", { choices: { "embed.tags": false } });
      const l = yield* settings.layers("mine", yield* settings.currentPin);
      expect(l.profile?.values).toEqual({ "quality.codec": "compatible", "embed.tags": false });
      expect(l.defaults).toEqual({ "quality.codec": "compatible", "embed.chapters": false });
    }),
);

it.effect(
  "resolves a built-in's own values under the user's changes, inherit dropping one, which its record shows as given way",
  () =>
    Effect.gen(function* () {
      const { settings, profile, record } = yield* setup;
      const tv = yield* settings.layers("builtin.tv_1080p", 0);
      expect(tv.profile?.values).toEqual({
        kind: "video",
        "quality.height": 1080,
        "quality.codec": "h264",
        "convert.missing": true,
        "container.video": "mp4",
      });
      expect([...(tv.profile?.builtIn ?? [])].sort()).toEqual([
        "container.video",
        "convert.missing",
        "kind",
        "quality.codec",
        "quality.height",
      ]);

      yield* profile("builtin.tv_1080p", {
        choices: { "quality.height": 720, "container.video": "inherit", kind: "video" },
      });
      const pin = yield* settings.currentPin;
      const after = yield* settings.layers("builtin.tv_1080p", pin);
      expect(after.profile?.values).toEqual({
        "quality.height": 720,
        "quality.codec": "h264",
        "convert.missing": true,
        kind: "video",
      });
      expect([...(after.profile?.builtIn ?? [])]).toEqual(["quality.codec", "convert.missing"]);

      const rec = yield* record("builtin.tv_1080p");
      expect(rec.builtIn).toBe("tv_1080p");
      expect(rec.modified).toBe(true);
      expect(rec.message).toBe("1080p for TVs");
      expect(rec.layer).toEqual({
        "quality.height": { value: 720, source: "set" },
        "quality.codec": { value: "h264", source: "built_in" },
        "convert.missing": { value: true, source: "built_in" },
        kind: { value: "video", source: "set" },
        // Use my default: the row follows the layers below.
        "container.video": { value: "inherit", source: "set" },
      });
      expect(keys(yield* record("builtin.audio"))).toEqual(["kind"]);
      expect((yield* record("builtin.audio")).modified).toBe(false);
    }),
);

it.effect(
  "suggests a rename when an edit changes a value a built-in's name names, and not when its own value gives way to your defaults that hold it or an older core's value means the same",
  () =>
    Effect.gen(function* () {
      const { profile, record, run } = yield* setup;
      const codes = (r: Report) => r.notices.map((n) => n["code"]);
      expect(codes(yield* profile("builtin.tv_1080p", { choices: { folder: "~/TV" } }))).toEqual(
        [],
      );
      // An older core's `compatible` is the H.264 with Convert it names.
      expect(
        codes(yield* profile("builtin.tv_1080p", { choices: { "quality.codec": "compatible" } })),
      ).toEqual([]);
      expect(
        (yield* profile("builtin.tv_1080p", { choices: { "quality.height": 720 } })).notices,
      ).toMatchObject([
        {
          code: "rename_suggested",
          params: { profile: "builtin.tv_1080p" },
          message: expect.stringContaining("1080p for TVs"),
        },
      ]);
      // Bug: Make this your default on 720p's own height suggested a rename,
      // though the profile still gives 720, now through your defaults.
      const [height] = makeDefaults(yield* record("builtin.720p")).filter(
        (a) => a.params?.["choice"] === "quality.height",
      );
      expect((yield* run(height)).flatMap((r) => r.notices.map((n) => n["code"]))).toEqual([]);
      // Giving way to your defaults that hold another value does change it.
      expect(
        codes(yield* profile("builtin.1080p", { choices: { "quality.height": "inherit" } })),
      ).toEqual(["rename_suggested"]);
      // Not once the user has named it.
      yield* profile("builtin.tv_1080p", { name: "Bedroom TV" });
      expect(
        codes(yield* profile("builtin.tv_1080p", { choices: { "quality.height": 480 } })),
      ).toEqual([]);
    }),
);

it.effect("takes inherit only on a built-in, for a key it sets, refusing the batch whole", () =>
  Effect.gen(function* () {
    const { settings, profile, write } = yield* setup;
    expect(
      yield* write([
        { ref: { _tag: "profile", key: "builtin.audio" }, patch: { choices: { folder: "~/x" } } },
        {
          ref: { _tag: "profile", key: "builtin.audio" },
          patch: { choices: { "quality.height": "inherit" } },
        },
      ]),
    ).toMatchObject({
      _tag: "invalid",
      problems: [
        {
          path: ["batch", 1, "patch", "choices", "quality.height"],
          code: "inherit_needs_built_in_value",
        },
      ],
    });
    yield* profile("mine", { new: true, name: "Mine" });
    expect(
      yield* write([
        { ref: { _tag: "profile", key: "mine" }, patch: { choices: { kind: "inherit" } } },
      ]),
    ).toMatchObject({ _tag: "invalid" });
    expect(
      (yield* settings.layers("builtin.audio", yield* settings.currentPin)).profile?.values,
    ).toEqual({ kind: "audio" });
  }),
);

it.effect("refuses a new profile or profile group under the built-ins' prefix", () =>
  Effect.gen(function* () {
    const { write } = yield* setup;
    for (const tag of ["profile", "profile_group"])
      expect(
        yield* write([{ ref: { _tag: tag, key: "builtin.mine" }, patch: { new: true } }]),
        tag,
      ).toMatchObject({ _tag: "invalid", problems: [{ path: ["batch", 0, "ref", "key"] }] });
  }),
);

it.effect("applies a draft as an edit would, over what the pin reads", () =>
  Effect.gen(function* () {
    const { settings } = yield* setup;
    const draft = yield* settings.layers("builtin.audio", 0, {
      layer: "profile",
      patch: { kind: "inherit", "quality.height": "inherit", folder: "~/a" },
    });
    expect(draft.profile?.values).toEqual({ folder: "~/a" });
    expect(draft.invalid).toEqual(["quality.height"]);
    const fresh = yield* settings.layers(null, 0, { layer: "profile", patch: { kind: "audio" } });
    expect(fresh.profile?.values).toEqual({ kind: "audio" });
    // Bug: a draft for a new profile under a key of its own was dropped.
    const keyed = yield* settings.layers("brand_new", 0, {
      layer: "profile",
      patch: { kind: "audio" },
    });
    expect(keyed.profile?.values).toEqual({ kind: "audio" });
    const typed = yield* settings.layers(null, 0, {
      layer: "type_defaults",
      libraryType: "music",
      patch: { folder: "~/M" },
    });
    expect(typed.types).toEqual({ music: { folder: "~/M" } });
  }),
);

it.effect(
  "ships the built-ins, For sharing among them, 240p and 144p removed, in their order before the user's",
  () =>
    Effect.gen(function* () {
      const { settings, profile } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine" });
      expect(yield* settings.profileKeys()).toEqual([
        "builtin.best",
        "builtin.2160p",
        "builtin.1440p",
        "builtin.1080p",
        "builtin.720p",
        "builtin.480p",
        "builtin.tv_1080p",
        "builtin.tv_720p",
        "builtin.tv_480p",
        "builtin.share",
        "builtin.audio",
        "builtin.subtitles",
        "builtin.everything",
        "builtin.images",
        "builtin.documents",
        "mine",
      ]);
      expect(yield* settings.profileKeys({ state: ["removed"] })).toEqual([
        "builtin.no_sound",
        "builtin.240p",
        "builtin.144p",
      ]);
      expect(yield* settings.profileKeys({ text: "720p for" })).toEqual(["builtin.tv_720p"]);
      expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["mine"]);
      expect((yield* settings.layers("builtin.best", 0)).profile?.values).toEqual({
        kind: "video",
        "quality.height": "any",
      });
      // One built-in per kind the video ones leave out; Video without sound
      // ships hidden, as 240p does.
      for (const [code, kind] of [
        ["everything", "as_served"],
        ["images", "images"],
        ["documents", "documents"],
        ["no_sound", "picture"],
      ] as const)
        expect((yield* settings.layers(`builtin.${code}`, 0)).profile?.values).toEqual({ kind });
      // For sharing: a 720p H.264 MP4, converted smaller, its sound evened.
      expect((yield* settings.layers("builtin.share", 0)).profile?.values).toEqual({
        kind: "video",
        "quality.height": 720,
        "quality.codec": "h264",
        "convert.missing": true,
        "container.video": "mp4",
        "convert.quality": "smaller",
        loudness: "adjust",
      });
    }),
);

it.effect("creates a profile under a key of its own or a generated one, refusing a taken key", () =>
  Effect.gen(function* () {
    const { profile, one, record } = yield* setup;
    const generated = yield* one([{ ref: { _tag: "profile" }, patch: { name: "Gen" } }]);
    expect(generated.outcome).toBe("created");
    const key = (generated.created as { key: string }).key;
    expect((yield* record(key)).message).toBe("Gen");
    expect((yield* profile("mine", { new: true, name: "A" })).outcome).toBe("created");
    expect(yield* profile("mine", { new: true, name: "B" })).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "exists" }],
    });
    expect(yield* profile("builtin.720p", { new: true })).toMatchObject({
      skipped: [{ code: "exists" }],
    });
  }),
);

// Bug: `musik` offered best, 720p and 480p, never the profile named Music.
it.effect(
  "refuses an edit to a profile that doesn't exist, naming the nearest by key, built-in code or name, case aside",
  () =>
    Effect.gen(function* () {
      const { profile } = yield* setup;
      yield* profile("mine", { new: true, name: "A" });
      yield* profile("p_x7", { new: true, name: "Music" });
      for (const [asked, nearest] of [
        ["mien", "mine"],
        ["musik", "p_x7"],
        ["Audio onyl", "builtin.audio"],
        ["AUDIO", "builtin.audio"],
      ] as const) {
        const missing = yield* profile(asked, { name: "x" });
        expect(missing.skipped).toMatchObject([{ code: "not_found" }]);
        expect((missing.skipped[0]!["nearest"] as Array<unknown>)[0], asked).toEqual({
          _tag: "profile",
          key: nearest,
        });
      }
    }),
);

it.effect(
  "names a user's new profile made with no name as a new group is named, keeps a user's profile named, and a built-in's name falls back to its own",
  () =>
    Effect.gen(function* () {
      const { profile, record } = yield* setup;
      yield* profile("nameless", { new: true });
      yield* profile("unnamed", { new: true, choices: { kind: "audio" } });
      expect([(yield* record("nameless")).message, (yield* record("unnamed")).message]).toEqual([
        "New profile",
        "New profile 2",
      ]);
      yield* profile("mine", { new: true, name: "A" });
      expect(yield* profile("mine", { name: null })).toMatchObject({
        skipped: [{ code: "not_settable", path: ["patch", "name"] }],
      });
      expect((yield* profile("builtin.720p", { name: "Seven" })).outcome).toBe("changed");
      expect((yield* profile("builtin.720p", { name: null })).outcome).toBe("changed");
      expect((yield* record("builtin.720p")).message).toBe("720p video");
    }),
);

it.effect("Duplicate makes a new profile only, from one that exists", () =>
  Effect.gen(function* () {
    const { profile } = yield* setup;
    expect(
      yield* profile("copy", { new: true, name: "C", copyOf: { profile: "nope" } }),
    ).toMatchObject({
      skipped: [{ code: "not_found", path: ["patch", "copyOf", "profile"] }],
    });
    expect(yield* profile("builtin.audio", { copyOf: { profile: "builtin.720p" } })).toMatchObject({
      skipped: [{ code: "not_settable", path: ["patch", "copyOf", "profile"] }],
    });
  }),
);

it.effect(
  "refuses what a user's profile can't take: Reset, adopt, and copyOf with no copied layer",
  () =>
    Effect.gen(function* () {
      const { profile } = yield* setup;
      yield* profile("mine", { new: true, name: "A" });
      expect(yield* profile("mine", { reset: true })).toMatchObject({
        skipped: [{ code: "not_settable", path: ["patch", "reset"] }],
      });
      // Tasks builds the layer a copyOf copies; adopt isn't built.
      expect(yield* profile("mine", { copyOf: { task: "t1" } })).toMatchObject({
        skipped: [{ code: "not_built", path: ["patch", "copyOf"] }],
      });
      expect(yield* profile("mine", { adopt: true })).toMatchObject({
        skipped: [{ code: "not_built" }],
      });
    }),
);

it.effect("refuses an edit read at a stale revision, or the whole batch when atomic", () =>
  Effect.gen(function* () {
    const { profile, write, settings } = yield* setup;
    const made = yield* profile("mine", { new: true, name: "A" });
    yield* profile("mine", { name: "B" });
    expect(yield* profile("mine", { name: "C" }, made.revision)).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "changed_since" }],
    });
    // Writing back what was read is never stale.
    expect((yield* profile("mine", { name: "B" }, made.revision)).outcome).toBe("unchanged");
    const pin = yield* settings.currentPin;
    expect(
      yield* write(
        [
          { ref: { _tag: "defaults" }, patch: { choices: { folder: "~/x" } } },
          { ref: { _tag: "profile", key: "mine" }, patch: { name: "D" }, revision: made.revision! },
        ],
        { atomic: true },
      ),
    ).toMatchObject({ _tag: "stale", changed: [{ ref: { _tag: "profile", key: "mine" } }] });
    // Nothing of the refused batch landed.
    expect(yield* settings.currentPin).toBe(pin);
    // A dry run changes nothing and returns the revision to send.
    const now = (yield* settings.profileRecord("mine"))!.revision;
    const dry = yield* write([{ ref: { _tag: "profile", key: "mine" }, patch: { name: "E" } }], {
      dryRun: true,
    });
    expect(dry).toMatchObject({ _tag: "done", results: [{ outcome: "changed", revision: now }] });
    expect((yield* settings.profileRecord("mine"))!.message).toBe("B");
  }),
);

// ARCHITECTURE.md, Contract and handshake: an item's `revision` is the one
// its record was read at, and each write reports the revision to send next.
it.effect(
  "takes a write sent with the revision the last one reported, and refuses one sent with an older one, on every record",
  () =>
    Effect.gen(function* () {
      const { one, write, profile, remove, setActive, group, removeGroup } = yield* setup;
      const item = (ref: object, patch: object, revision?: string): Item => ({
        ref: ref as never,
        patch: patch as never,
        ...(revision === undefined ? {} : { revision }),
      });
      yield* profile("mine", { new: true, name: "Mine" });
      yield* group("kids", { new: true, name: "Kids" });
      const writers: ReadonlyArray<
        (n: number, revision?: string) => Effect.Effect<Report, unknown>
      > = [
        (n, r) => one([item({ _tag: "defaults" }, { choices: { folder: `~/d${n}` } }, r)]),
        (n, r) =>
          one([
            item({ _tag: "defaults", libraryType: "music" }, { choices: { folder: `~/m${n}` } }, r),
          ]),
        (n, r) => one([item({ _tag: "setting", key: "speed_limit" }, { value: n * 1000 }, r)]),
        (n, r) => profile("mine", { name: `Mine ${n}` }, r),
        (n, r) => setActive(n % 2 === 1 ? "mine" : "builtin.720p", r),
        (n, r) => group("kids", { name: `Kids ${n}` }, r),
      ];
      for (const w of writers) {
        const first = yield* w(1);
        expect(first.outcome).toBe("changed");
        expect((yield* w(2, first.revision)).outcome).toBe("changed");
        expect(yield* w(3, first.revision)).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "changed_since" }],
        });
      }
      // An atomic batch whose every item is current lands whole.
      const current = yield* write(
        [item({ _tag: "setting", key: "speed_limit" }, { value: 9000 })],
        { dryRun: true },
      );
      const revision = current._tag === "done" ? current.results[0]!.revision : undefined;
      expect(
        yield* write([item({ _tag: "setting", key: "speed_limit" }, { value: 9000 }, revision)], {
          atomic: true,
        }),
      ).toMatchObject({ _tag: "done", results: [{ outcome: "changed" }] });

      // Removing is a write too.
      const read = yield* profile("mine", { name: "Read" });
      yield* profile("mine", { name: "Changed" });
      expect(yield* remove("mine", read.revision)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      const removed = yield* remove("mine");
      expect(removed.outcome).toBe("hidden");
      expect((yield* profile("mine", { restore: true }, removed.revision)).outcome).toBe("changed");
      const named = yield* group("kids", { name: "Read" });
      yield* group("kids", { name: "Changed" });
      expect(yield* removeGroup("kids", named.revision)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
    }),
);

it.effect("places profiles before, after, first and last, and refuses a removed neighbour", () =>
  Effect.gen(function* () {
    const { settings, profile, remove } = yield* setup;
    yield* profile("a", { new: true, name: "A" });
    yield* profile("b", { new: true, name: "B" });
    yield* profile("c", { new: true, name: "C", place: "first" });
    const order = () => Effect.map(settings.profileKeys({ builtIn: false }), (k) => k.join(" "));
    expect(yield* order()).toBe("c a b");
    expect((yield* settings.profileKeys())[0]).toBe("c");
    yield* profile("c", { place: { after: "a" } });
    expect(yield* order()).toBe("a c b");
    yield* profile("b", { place: { before: "a" } });
    expect(yield* order()).toBe("b a c");
    yield* profile("b", { place: "last" });
    expect(yield* order()).toBe("a c b");
    // Placing where it stands changes nothing.
    expect((yield* profile("c", { place: { after: "a" } })).outcome).toBe("unchanged");
    yield* profile("builtin.audio", { place: { before: "builtin.best" } });
    expect((yield* settings.profileKeys())[0]).toBe("builtin.audio");

    yield* remove("b");
    const refused = yield* profile("a", { place: { after: "b" } });
    expect(refused).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "profile_removed", params: { key: "b" } }],
      actions: [{ code: "restore_profile" }],
    });
    // A place beside no profile is about the profile placed, at its patch's
    // place, with the key it looked for, which is how a client names it.
    expect(yield* profile("a", { place: { after: "zz" } })).toMatchObject({
      skipped: [
        {
          code: "not_found",
          params: { key: "zz" },
          path: ["patch", "place"],
          of: { _tag: "profile", key: "a" },
        },
      ],
    });
  }),
);

it.effect("two places beside the same profile, from two clients at once, both land", () =>
  Effect.gen(function* () {
    const { settings, profile, write } = yield* setup;
    for (const k of ["a", "b", "x", "y"]) yield* profile(k, { new: true, name: k });
    const place = (key: string) =>
      write([{ ref: { _tag: "profile", key }, patch: { place: { after: "a" } } }]);
    const [px, py] = yield* Effect.all([place("x"), place("y")], { concurrency: "unbounded" });
    expect(px._tag).toBe("done");
    expect(py._tag).toBe("done");
    const order = yield* settings.profileKeys({ builtIn: false });
    expect(order[0]).toBe("a");
    expect(order.slice(1, 3).sort()).toEqual(["x", "y"]);
    expect(order[3]).toBe("b");
    const ords = yield* Effect.forEach(order, (k) =>
      Effect.map(settings.profileRecord(k), (r) => r!.order),
    );
    expect(new Set(ords).size).toBe(4);
  }),
);

it.effect(
  "remove hides a profile, moves the devices using it to 1080p video, makes the sites that remembered it forget it, and Undo puts them all back",
  () =>
    Effect.gen(function* () {
      const { settings, device, profile, remove, setActive, run, record, site } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine" });
      yield* profile("other", { new: true, name: "Other" });
      yield* setActive("mine");
      yield* site("instagram", "mine");
      yield* site("pinterest", "mine");
      yield* site("tiktok", "other");
      const remembered = () =>
        Effect.map(settings.siteProfiles(["instagram", "pinterest", "tiktok"]), (m) =>
          Object.fromEntries(m),
        );
      expect(yield* settings.activeProfile(device)).toBe("mine");
      const dev = yield* settings.deviceRecord(device, device);
      expect(dev).toMatchObject({
        spec: { activeProfile: "mine" },
        activeProfileStamp: { client: "renderer", device },
        thisSession: true,
        paired: false,
      });
      expect(Result.isSuccess(decodeStrict(AnyRecord, dev))).toBe(true);
      expect((yield* record("mine")).followers.devices.count).toBe(1);

      const removed = yield* remove("mine");
      expect(removed.outcome).toBe("hidden");
      expect(removed.notices).toMatchObject([
        {
          code: "profile_removed_active",
          params: {
            count: 1,
            of: { _tag: "device", where: { ids: [device] } },
            profile: "builtin.1080p",
          },
          message: "1 devices used this profile and now use 1080p video",
        },
        {
          code: "profile_removed_sites",
          params: { count: 2, of: { _tag: "site", where: { ids: ["instagram", "pinterest"] } } },
        },
      ]);
      expect(yield* remembered()).toEqual({ tiktok: "other" });
      // The notice's sites still list, so a client can name them.
      expect(
        (yield* settings.sitePlaces({ ids: ["instagram", "pinterest"] })).map((p) => p.key),
      ).toEqual(["instagram", "pinterest"]);
      expect(yield* settings.activeProfile(device)).toBe("builtin.1080p");
      const rec = yield* record("mine");
      expect(rec.state).toBe("removed");
      expect(rec.actions.map((a) => a.code)).toEqual(["restore_profile"]);
      expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["other"]);
      expect((yield* remove("mine")).outcome).toBe("unchanged");

      const undo = (yield* run(removed.actions![0]))!;
      expect(undo.map((r) => r.outcome)).toEqual(["changed", "changed", "changed", "changed"]);
      expect(yield* settings.activeProfile(device)).toBe("mine");
      expect(yield* remembered()).toEqual({
        instagram: "mine",
        pinterest: "mine",
        tiktok: "other",
      });
      expect((yield* record("mine")).state).toBe("active");
      // Bug: Undo put the profile last; it goes back where it stood.
      expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["mine", "other"]);
    }),
);

// A site's profile is its own record, apart from its sign-in: a person
// names the site by its key, a host or a link, as the site rules read it,
// and the report names the site's key.
it.effect(
  "a site remembers a profile named by its key, a host or a link, forgets it on null with an Undo that remembers it again unless the site changed since, and never takes a removed one",
  () =>
    Effect.gen(function* () {
      const { settings, profile, remove, site, siteRecord, run } = yield* setup;
      yield* profile("images", { new: true, name: "Images" });
      yield* profile("gone", { new: true, name: "Gone" });
      expect(yield* siteRecord("instagram")).toMatchObject({
        ref: { _tag: "site", site: "instagram" },
        spec: {},
        hosts: expect.arrayContaining(["instagram.com"]),
      });
      const byLink = yield* site("https://www.instagram.com/reel/C9xQ2/", "images");
      expect(byLink).toMatchObject({
        ref: { _tag: "site", site: "instagram" },
        outcome: "changed",
      });
      expect((yield* siteRecord("instagram")).spec).toEqual({ profile: "images" });
      expect((yield* site("instagram.com", "images")).outcome).toBe("unchanged");
      // A link no site rule claims is its host's site.
      expect((yield* site("https://saltyshots.blog/post/42", "images")).ref).toEqual({
        _tag: "site",
        site: "saltyshots.blog",
      });
      expect((yield* settings.sitePlaces()).map((p) => p.key)).toEqual([
        "instagram",
        "saltyshots.blog",
      ]);
      expect((yield* site("not a site", "images")).skipped).toMatchObject([{ code: "not_found" }]);
      expect(yield* settings.siteRecord("instgram")).toBeUndefined();
      yield* remove("gone");
      const refused = yield* site("youtube", "gone");
      expect(refused.outcome).toBe("refused");
      expect(refused.skipped).toMatchObject([
        { code: "profile_removed", path: ["patch", "profile"] },
      ]);
      expect(refused.actions?.map((a) => a["code"])).toEqual(["restore_profile"]);
      const forgot = yield* site("instagram", null);
      expect(forgot.outcome).toBe("changed");
      expect((yield* siteRecord("instagram")).spec).toEqual({});
      expect((yield* settings.sitePlaces()).map((p) => p.key)).toEqual(["saltyshots.blog"]);
      expect(forgot.actions?.map((a) => a["code"])).toEqual(["undo"]);
      expect((yield* run(forgot.actions![0]))!.map((r) => r.outcome)).toEqual(["changed"]);
      expect((yield* siteRecord("instagram")).spec).toEqual({ profile: "images" });
      // A site that changed since its profile was forgotten keeps the change.
      const again = yield* site("instagram", null);
      yield* site("instagram", "builtin.audio");
      expect((yield* run(again.actions![0]))!.map((r) => r.outcome)).toEqual(["refused"]);
      expect((yield* siteRecord("instagram")).spec).toEqual({ profile: "builtin.audio" });
      // Remembering a profile has no Undo: the site's picker sets it back.
      expect((yield* site("youtube", "images")).actions ?? []).toEqual([]);
    }),
);

// The removal's report counts the devices; each device's own record says
// so too, by the profile's name, until it is dismissed or the device picks
// a profile again, and offers the profile back while it is removed.
it.effect("a device whose active profile was removed shows it until dismissed or replaced", () =>
  Effect.gen(function* () {
    const { settings, device, profile, remove, setActive, run } = yield* setup;
    yield* profile("mine", { new: true, name: "Mine" });
    yield* profile("other", { new: true, name: "Other" });
    const notices = Effect.map(settings.deviceRecord(device, device), (d) => {
      expect(Result.isSuccess(decodeStrict(AnyRecord, d))).toBe(true);
      // Each action is one the contract allows on a device's record.
      expect(strayActions(d)).toEqual([]);
      return d!.notices as ReadonlyArray<{
        code: string;
        params: object;
        actions: ReadonlyArray<{ code: string }>;
      }>;
    });
    const action = (n: { actions: ReadonlyArray<{ code: string }> }, code: string) =>
      n.actions.find((a) => a.code === code);
    yield* setActive("mine");
    expect(yield* notices).toEqual([]);
    yield* remove("mine");
    const told = yield* notices;
    // Named by key, which every client words in its language.
    expect(told).toMatchObject([
      {
        code: "device_profile_removed",
        params: { profile: "mine" },
        message: expect.stringContaining("Mine"),
      },
    ]);
    expect(told[0]!.actions.map((a) => a.code)).toEqual(["dismiss", "restore_profile"]);
    expect(yield* run(action(told[0]!, "dismiss"))).toMatchObject([{ outcome: "changed" }]);
    expect(yield* notices).toEqual([]);

    // Restore brings the profile back as this device's own.
    yield* setActive("other");
    yield* remove("other");
    const again = yield* notices;
    expect(again.map((n) => n.code)).toEqual(["device_profile_removed"]);
    yield* run(action(again[0]!, "restore_profile"));
    expect(yield* settings.activeProfile(device)).toBe("other");
    expect(yield* notices).toEqual([]);

    // Picking another profile ends it too.
    yield* remove("other");
    yield* profile("third", { new: true, name: "Third" });
    yield* setActive("third");
    expect(yield* notices).toEqual([]);
  }),
);

it.effect("a removed profile still reads for its tasks, and can't be made active", () =>
  Effect.gen(function* () {
    const { settings, profile, remove, setActive } = yield* setup;
    yield* profile("mine", { new: true, name: "Mine", choices: { kind: "audio" } });
    yield* remove("mine");
    expect((yield* settings.layers("mine", 0)).profile?.values).toEqual({ kind: "audio" });
    expect(yield* settings.used("mine", 0)).toMatchObject({ state: "removed" });
    expect(yield* setActive("mine")).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "profile_removed", params: { key: "mine" } }],
      actions: [{ code: "restore_profile" }],
    });
  }),
);

it.effect(
  "removing a device's profile moves it to 1080p video, else the first shown, else shows 1080p video again",
  () =>
    Effect.gen(function* () {
      const { settings, device, profile, remove, setActive } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine", place: "first" });
      yield* setActive("mine");
      // 1080p video is hidden: the first profile in the user's order is next.
      yield* remove("builtin.1080p");
      yield* remove("mine");
      const first = (yield* settings.profileKeys())[0]!;
      expect(yield* settings.activeProfile(device)).toBe(first);
      expect(first).not.toBe("builtin.1080p");
      // Every other profile hidden: 1080p video shows again for the device.
      yield* setActive(first);
      for (const key of yield* settings.profileKeys()) yield* remove(key);
      expect(yield* settings.activeProfile(device)).toBe("builtin.1080p");
      expect(yield* settings.profileKeys()).toEqual(["builtin.1080p"]);
      // The last profile shown can't go: a device always has one.
      expect(yield* remove("builtin.1080p")).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "last_profile" }],
      });
    }),
);

it.effect(
  "a remove's Undo skips a device changed since; Restore alone leaves the device on 1080p video and goes last",
  () =>
    Effect.gen(function* () {
      const { settings, device, profile, remove, setActive, run, write } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine" });
      yield* profile("other", { new: true, name: "Other" });
      yield* setActive("mine");
      const removed = yield* remove("mine");
      yield* setActive("other");
      const skipped = yield* run(removed.actions![0]);
      expect(skipped.map((r) => r.outcome)).toEqual(["changed", "refused"]);
      expect(skipped[1]!.skipped).toMatchObject([{ code: "changed_since" }]);
      expect(yield* settings.activeProfile(device)).toBe("other");
      yield* setActive("mine");
      yield* remove("mine");
      const restored = yield* write([
        { ref: { _tag: "profile", key: "mine" }, patch: { restore: true } },
      ]);
      expect(restored._tag).toBe("done");
      expect(yield* settings.activeProfile(device)).toBe("builtin.1080p");
      // Restored, it goes last.
      expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["other", "mine"]);
    }),
);

it.effect("removes and restores a built-in, keeping its changes", () =>
  Effect.gen(function* () {
    const { settings, profile, remove, record } = yield* setup;
    yield* profile("builtin.720p", { choices: { "container.video": "mp4" } });
    yield* remove("builtin.720p");
    expect(yield* settings.profileKeys()).not.toContain("builtin.720p");
    yield* profile("builtin.720p", { restore: true });
    expect((yield* record("builtin.720p")).spec).toEqual({
      choices: { "container.video": "mp4" },
    });
    // A built-in shipped removed is restorable, and a reset keeps it removed.
    yield* profile("builtin.240p", { name: "Tiny" });
    yield* profile("builtin.240p", { reset: true });
    expect((yield* record("builtin.240p")).state).toBe("removed");
    yield* profile("builtin.240p", { restore: true });
    expect(yield* settings.profileKeys()).toContain("builtin.240p");
  }),
);

it.effect(
  "a profile's record shows the icon it has: a built-in's own until the user picks one, a user's profile only its own",
  () =>
    Effect.gen(function* () {
      const { profile, record } = yield* setup;
      // Built-ins show their shipped icon.
      expect((yield* record("builtin.audio")).icon).toBe("audio");
      yield* profile("builtin.audio", { icon: "podcast" });
      const picked = yield* record("builtin.audio");
      expect([picked.icon, picked.spec.icon]).toEqual(["podcast", "podcast"]);
      yield* profile("builtin.audio", { reset: true });
      const reset = yield* record("builtin.audio");
      // Never the user's own, so configuration as code doesn't export it.
      expect([reset.icon, reset.spec.icon]).toEqual(["audio", undefined]);
      yield* profile("mine", { new: true, name: "Mine", choices: { kind: "audio" } });
      expect((yield* record("mine")).icon).toBeUndefined();
    }),
);

it.effect(
  "Reset clears a built-in's changes; its Undo brings them back unless it changed since",
  () =>
    Effect.gen(function* () {
      const { profile, record, run } = yield* setup;
      yield* profile("builtin.1080p", {
        name: "Big",
        icon: "clip",
        choices: { "quality.height": 1440, folder: "~/V" },
      });
      expect((yield* record("builtin.1080p")).actions.map((a) => a.code)).toEqual([
        "remove",
        "reset_profile",
        "move_up",
        "move_down",
        "make_default",
        "make_default",
        "make_default",
        "make_default",
        "duplicate_profile",
      ]);
      const reset = yield* profile("builtin.1080p", { reset: true });
      const rec = yield* record("builtin.1080p");
      expect(rec).toMatchObject({ modified: false, message: "1080p video", spec: {} });
      expect(rec.layer).toEqual({
        kind: { value: "video", source: "built_in" },
        "quality.height": { value: 1080, source: "built_in" },
      });
      expect((yield* profile("builtin.1080p", { reset: true })).outcome).toBe("unchanged");

      const [undone] = yield* run(reset.actions![0]);
      expect(undone!.outcome).toBe("changed");
      expect((yield* record("builtin.1080p")).spec).toEqual({
        name: "Big",
        icon: "clip",
        choices: { "quality.height": 1440, folder: "~/V" },
      });

      const second = yield* profile("builtin.1080p", { reset: true });
      yield* profile("builtin.1080p", { icon: "video" });
      const [skipped] = yield* run(second.actions![0]);
      expect(skipped!.skipped).toMatchObject([{ code: "changed_since" }]);
      expect((yield* record("builtin.1080p")).spec).toEqual({ icon: "video" });
    }),
);

// Make this your default on a profile's row.
it.effect(
  "Make this your default on a profile offers each value your defaults don't hold already, one action per row and one for all, and writes the value to your defaults and unsets it in the profile in one atomic call",
  () =>
    Effect.gen(function* () {
      const { settings, profile, record, run, one, write } = yield* setup;
      yield* profile("mine", {
        new: true,
        name: "Mine",
        choices: { "quality.height": 720, "quality.frameRate": 30, folder: "~/V" },
      });
      yield* one([
        {
          ref: { _tag: "defaults" },
          patch: { choices: { "quality.frameRate": 30, "quality.height": 480 } },
        },
      ]);
      const offers = () => Effect.map(record("mine"), makeDefaults);
      const rows = (yield* offers()).map((a) => a.changes!.map((c) => c.choice).sort());
      // The frame rate is in your defaults already; one action carries both rows.
      expect(rows.map((r) => r.join()).sort()).toEqual([
        "folder",
        "folder,quality.height",
        "quality.height",
      ]);
      const height = (yield* offers()).find((a) => a.params?.["choice"] === "quality.height")!;
      // Before: your defaults' own value; Automatic where they hold none.
      expect(height.changes).toEqual([
        { choice: "quality.height", before: { value: 480, source: "set" }, after: 720 },
      ]);
      expect(
        (yield* offers()).find((a) => a.params?.["choice"] === "folder")!.changes![0]!.before,
      ).toEqual({ source: "automatic" });
      // Sent unread, atomic, to your defaults and the profile.
      expect((height.call as { atomic?: boolean }).atomic).toBe(true);
      yield* run(height);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({
        "quality.frameRate": 30,
        "quality.height": 720,
      });
      expect((yield* record("mine")).spec.choices).toEqual({
        "quality.frameRate": 30,
        folder: "~/V",
      });
      // The one row left offers no action for all.
      expect((yield* offers()).map((a) => a.params)).toEqual([{ choice: "folder" }]);
      // It doesn't go through once your defaults changed since it was read.
      const [again] = yield* offers();
      yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { "quality.codec": "av1" } } }]);
      const sent = again!.call as { batch: Array<never>; atomic?: boolean };
      expect((yield* write(sent.batch, { atomic: sent.atomic ?? false }))._tag).toBe("stale");
      // It takes the profile's value as it is when it runs, a change since
      // it was read included.
      const [folder] = yield* offers();
      yield* profile("mine", { choices: { folder: "~/W" } });
      const call = folder!.call as { batch: Array<never>; atomic?: boolean };
      const w = yield* write(call.batch, { atomic: call.atomic ?? false });
      expect(w._tag).toBe("done");
      expect((yield* settings.defaultsRecord()).spec.choices).toMatchObject({ folder: "~/W" });
      expect((yield* record("mine")).spec.choices).not.toHaveProperty("folder");
    }),
);

it.effect(
  "Make this your default on a built-in's own value sets it to inherit in the profile, so it follows your defaults",
  () =>
    Effect.gen(function* () {
      const { settings, record, run } = yield* setup;
      const height = makeDefaults(yield* record("builtin.720p")).find((a) =>
        a.changes?.some((c) => c.choice === "quality.height"),
      );
      expect(height!.changes!.map((c) => [c.choice, c.after])).toEqual([["quality.height", 720]]);
      yield* run(height);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({ "quality.height": 720 });
      const rec = yield* record("builtin.720p");
      expect(rec.spec.choices).toEqual({ "quality.height": "inherit" });
      expect(rec.layer["quality.height"]).toEqual({ value: "inherit", source: "set" });
      // It follows your defaults now, which hold the value: nothing left to offer for it.
      expect(
        makeDefaults(rec).filter((a) => a.changes?.some((c) => c.choice === "quality.height")),
      ).toEqual([]);
    }),
);

// Bug: the call's report named only your defaults' choices, and a dry run
// not even the profile's, so an agent couldn't see what the profile would
// give up.
it.effect(
  "Make this your default names the choices the profile gives up in its report, in a dry run too",
  () =>
    Effect.gen(function* () {
      const { settings, record, one, run } = yield* setup;
      const height = makeDefaults(yield* record("builtin.720p")).find((a) =>
        a.changes?.some((c) => c.choice === "quality.height"),
      );
      const batch = (height as unknown as { call: { batch: never } }).call.batch;
      const dry = yield* one(batch, { dryRun: true });
      expect(dry.changed).toEqual([
        ["choices", "quality.height"],
        ["copyOf", "profile", "quality.height"],
      ]);
      expect((yield* record("builtin.720p")).spec.choices).toBeUndefined();
      expect((yield* run(height))[0]!.changed).toEqual(dry.changed);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({ "quality.height": 720 });
    }),
);

it.effect(
  "Make this your default sets a user's change over a built-in's own value to inherit, and unsets a change the built-in has no value under",
  () =>
    Effect.gen(function* () {
      const { settings, profile, record, run } = yield* setup;
      yield* profile("builtin.1080p", { choices: { "quality.height": 1440, folder: "~/V" } });
      const row = (choice: string) =>
        Effect.map(record("builtin.1080p"), (r) =>
          makeDefaults(r).find((a) => a.params?.["choice"] === choice),
        );
      yield* run((yield* row("quality.height"))!);
      // The built-in's own 1080 would show again if the 1440 were just unset.
      expect((yield* record("builtin.1080p")).spec.choices).toEqual({
        "quality.height": "inherit",
        folder: "~/V",
      });
      yield* run((yield* row("folder"))!);
      expect((yield* record("builtin.1080p")).spec.choices).toEqual({
        "quality.height": "inherit",
      });
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({
        "quality.height": 1440,
        folder: "~/V",
      });
    }),
);

it.effect(
  "Make this your default for all rows writes every row to your defaults, and unsets in the profile only the rows no library type's defaults read another value for",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one, record, run } = yield* setup;
      yield* profile("mine", {
        new: true,
        name: "Mine",
        choices: { "quality.height": 720, folder: "~/V", "quality.codec": "av1" },
      });
      yield* one([
        {
          ref: { _tag: "defaults", libraryType: "shows" },
          patch: { choices: { "quality.height": 480 } },
        },
        {
          // The same value as the profile's: the type reads nothing else.
          ref: { _tag: "defaults", libraryType: "music" },
          patch: { choices: { "quality.codec": "av1" } },
        },
      ]);
      const all = makeDefaults(yield* record("mine")).find(
        (a) => a.params?.["choice"] === undefined,
      )!;
      expect(all.changes!.map((c) => [c.choice, c.stays]).sort()).toEqual([
        ["folder", undefined],
        ["quality.codec", undefined],
        ["quality.height", "type_defaults"],
      ]);
      yield* run(all);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({
        "quality.height": 720,
        folder: "~/V",
        "quality.codec": "av1",
      });
      // The height stays in the profile, where shows downloads still read 720.
      expect((yield* record("mine")).spec.choices).toEqual({ "quality.height": 720 });
    }),
);

// Bug: a row read while no library type's defaults set its choice, run
// after shows' defaults set it, unset the profile's value, so shows
// downloads silently read the other value.
it.effect(
  "Make this your default is judged when it is written: a library type's defaults set since the row was read keep the profile's value",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one, record, run } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine", choices: { "quality.height": 720 } });
      const [height] = makeDefaults(yield* record("mine"));
      expect(height!.changes!.map((c) => [c.choice, c.stays])).toEqual([
        ["quality.height", undefined],
      ]);
      yield* one([
        {
          ref: { _tag: "defaults", libraryType: "shows" },
          patch: { choices: { "quality.height": 480 } },
        },
      ]);
      yield* run(height);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({ "quality.height": 720 });
      expect((yield* record("mine")).spec.choices).toEqual({ "quality.height": 720 });
    }),
);

it.effect(
  "A row's own Make this your default moves only its choice, even when it was the profile's one row and the profile has gained another since",
  () =>
    Effect.gen(function* () {
      const { settings, profile, record, run } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine", choices: { folder: "~/V" } });
      const [folder] = makeDefaults(yield* record("mine"));
      expect(folder!.params).toEqual({ choice: "folder" });
      yield* profile("mine", { choices: { "quality.height": 720 } });
      yield* run(folder);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({ folder: "~/V" });
      expect((yield* record("mine")).spec.choices).toEqual({ "quality.height": 720 });
    }),
);

it.effect(
  "Make this your default offers nothing for a removed profile, a profile with no values, an ask or the library type",
  () =>
    Effect.gen(function* () {
      const { profile, remove, record } = yield* setup;
      yield* profile("empty", { new: true, name: "Empty" });
      yield* profile("odd", {
        new: true,
        name: "Odd",
        choices: { "quality.height": "ask", libraryType: "music" },
      });
      yield* profile("gone", { new: true, name: "Gone", choices: { "quality.height": 720 } });
      expect(makeDefaults(yield* record("gone")).length).toBe(1);
      yield* remove("gone");
      for (const key of ["empty", "odd", "gone"])
        expect([key, makeDefaults(yield* record(key))]).toEqual([key, []]);
    }),
);

it.effect(
  "Make this your default on a profile's value keeps it in the profile, with `stays`, where a library type's defaults read another, and writes your defaults all the same",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one, record, run } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine", choices: { "quality.height": 720 } });
      yield* one([
        {
          ref: { _tag: "defaults", libraryType: "shows" },
          patch: { choices: { "quality.height": 480 } },
        },
      ]);
      const [height] = makeDefaults(yield* record("mine"));
      expect(height!.changes).toEqual([
        {
          choice: "quality.height",
          before: { source: "automatic" },
          after: 720,
          stays: "type_defaults",
        },
      ]);
      expect((height!.call as { batch: Array<{ ref: unknown }> }).batch.map((i) => i.ref)).toEqual([
        { _tag: "defaults" },
      ]);
      yield* run(height);
      expect((yield* settings.defaultsRecord()).spec.choices).toEqual({ "quality.height": 720 });
      expect((yield* record("mine")).spec.choices).toEqual({ "quality.height": 720 });
    }),
);

it.effect(
  "Update writes a diff onto the current version; its Undo restores it as a new version",
  () =>
    Effect.gen(function* () {
      const { settings, profile, run, record } = yield* setup;
      yield* profile("builtin.tv_720p", { choices: { folder: "~/TV" } }); // 1
      // Equal to the built-in's own: unchanged.  A different value: set.
      const update = yield* profile("builtin.tv_720p", { copyOf: { task: "t1" } }, undefined, {
        "quality.height": 480,
        "quality.codec": "h264",
        "convert.missing": true,
        kind: "video",
      }); // 2
      expect(update.changed).toEqual([["choices", "quality.height"]]);
      expect((yield* record("builtin.tv_720p")).spec.choices).toEqual({
        folder: "~/TV",
        "quality.height": 480,
      });
      expect(
        (yield* profile("builtin.tv_720p", { copyOf: { task: "t1" } }, undefined, {
          "quality.height": 480,
        })).outcome,
      ).toBe("unchanged");

      const [undone] = yield* run(update.actions![0]); // 3
      expect(undone!.outcome).toBe("changed");
      expect(yield* settings.currentPin).toBe(3);
      expect((yield* settings.layers("builtin.tv_720p", 3)).profile?.values).toMatchObject({
        folder: "~/TV",
      });
      expect((yield* settings.layers("builtin.tv_720p", 3)).profile?.values).toMatchObject({
        "quality.height": 720,
      });
      // The version Update made stays readable at its pin.
      expect((yield* settings.layers("builtin.tv_720p", 2)).profile?.values).toHaveProperty(
        "quality.height",
        480,
      );

      const second = yield* profile("builtin.tv_720p", { copyOf: { task: "t1" } }, undefined, {
        folder: "~/Other",
      });
      yield* profile("builtin.tv_720p", { name: "Mine" });
      const [skipped] = yield* run(second.actions![0]);
      expect(skipped!.skipped).toMatchObject([{ code: "changed_since" }]);

      // Save as new takes the copied layer whole.
      const saved = yield* profile(
        "fresh",
        { new: true, name: "Fresh", copyOf: { task: "t1" } },
        undefined,
        {
          kind: "audio",
          folder: "~/A",
        },
      );
      expect(saved.outcome).toBe("created");
      expect((yield* record("fresh")).spec.choices).toEqual({ kind: "audio", folder: "~/A" });
    }),
);

it.effect("keeps the user's defaults, global and per library type, versioned", () =>
  Effect.gen(function* () {
    const { settings, one } = yield* setup;
    const set = yield* one([
      {
        ref: { _tag: "defaults", libraryType: "music" },
        patch: { choices: { folder: "~/Music" } },
      },
    ]);
    expect(set).toMatchObject({ outcome: "changed", layer: "type_defaults" });
    expect(
      (yield* one([
        {
          ref: { _tag: "defaults", libraryType: "music" },
          patch: { choices: { folder: "~/Music" } },
        },
      ])).outcome,
    ).toBe("unchanged");
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 1080 } } }]);
    const rec = yield* settings.defaultsRecord("music");
    expect(Result.isSuccess(decodeStrict(AnyRecord, rec))).toBe(true);
    expect(rec).toMatchObject({ spec: { choices: { folder: "~/Music" } }, version: { seq: 1 } });
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: null } }]);
    const pin = yield* settings.currentPin;
    expect((yield* settings.layers(null, pin)).defaults).toBeUndefined();
    expect((yield* settings.layers(null, pin - 1)).defaults).toEqual({ "quality.height": 1080 });
    expect(Result.isSuccess(decodeStrict(AnyRecord, yield* settings.defaultsRecord()))).toBe(true);
  }),
);

const clash: ComputerProxy = { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] };
const viaClash = { _tag: "proxy", url: "http://127.0.0.1:7890", computer: true };

it.effect(
  "acts on the route it stores, and unset follows this computer's proxy, read at each request",
  () =>
    Effect.gen(function* () {
      const computer: { proxy: ComputerProxy } = { proxy: clash };
      const { settings, one, setting } = yield* setupOn("other", undefined, undefined, computer);
      const proxy = { _tag: "proxy", url: "http://127.0.0.1:9" };
      const route = (value: unknown) =>
        one([{ ref: { _tag: "setting", key: "route" }, patch: { value } }]);
      // As shipped: the computer's proxy, and none once it is turned off.
      expect(yield* settings.route).toEqual(viaClash);
      computer.proxy = { _tag: "none" };
      expect(yield* settings.route).toEqual({ _tag: "direct" });
      expect((yield* route(proxy)).outcome).toBe("changed");
      expect(yield* settings.route).toEqual(proxy);
      expect(yield* setting("route")).toMatchObject({ spec: { value: proxy }, userSet: true });
      expect((yield* route({ _tag: "direct" })).outcome).toBe("changed");
      computer.proxy = clash;
      expect(yield* settings.route).toEqual({ _tag: "direct" });
      expect((yield* route(null)).outcome).toBe("changed");
      expect(yield* settings.route).toEqual(viaClash);
      expect(yield* setting("route")).toMatchObject({
        spec: {},
        shipped: { _tag: "system" },
        userSet: false,
      });
      // Set by a script, which Arroxy can't follow: directly.
      computer.proxy = { _tag: "script" };
      expect(yield* settings.route).toEqual({ _tag: "direct" });
      // Never read: the computer's proxy with no address, held as down,
      // never directly.
      computer.proxy = { _tag: "unread" };
      expect(yield* settings.route).toEqual({ _tag: "proxy", url: "", computer: true });
    }),
);

it.effect(
  "the route's record says how this computer goes out, never its proxy's account or the hosts it sends around it",
  () =>
    Effect.gen(function* () {
      const computer: { proxy: ComputerProxy } = {
        proxy: { _tag: "proxy", url: "http://u:pw@127.0.0.1:7890", bypass: ["*.lan"] },
      };
      const { setting } = yield* setupOn("other", undefined, undefined, computer);
      const shown = (p: ComputerProxy) =>
        Effect.map(
          Effect.suspend(() => {
            computer.proxy = p;
            return setting("route");
          }),
          (r) => r["computer"],
        );
      expect(yield* shown(computer.proxy)).toEqual({ _tag: "proxy", url: "http://127.0.0.1:7890" });
      expect(yield* shown({ _tag: "script" })).toEqual({ _tag: "script" });
      expect(yield* shown({ _tag: "none" })).toEqual({ _tag: "direct" });
      expect(yield* shown({ _tag: "unread" })).toBeUndefined();
    }),
);

it.effect("a link to a host this computer sends around its proxy goes directly", () =>
  Effect.gen(function* () {
    const { settings } = yield* setupOn("other", undefined, undefined, {
      proxy: { ...clash, bypass: ["*.lan"] },
    });
    expect(yield* settings.routeTo("http://nas.lan/videos/1")).toEqual({ _tag: "direct" });
    expect(yield* settings.routeTo("https://www.youtube.com/watch?v=x")).toEqual(viaClash);
  }),
);

// A proxy address the core's own requests or the tools can't go out on
// would hold every download: saving it is refused, saying why and which
// forms work, while every form yt-dlp takes and Arroxy can use is kept as
// typed.
it.effect(
  "refuses saving a proxy address no request can go out on, saying why and the forms that work, and keeps one in any form yt-dlp takes as typed",
  () =>
    Effect.gen(function* () {
      const { settings, write } = yield* setup;
      const route = (url: string) =>
        write([
          { ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "proxy", url } } },
        ]);
      for (const [url, why, reason] of [
        ["socks4://10.0.0.1:1080", "socks4", "SOCKS4 isn't supported"],
        ["ftp://10.0.0.1:21", "kind", "Not a kind of proxy Arroxy uses"],
        ["not a proxy", "unreadable", "Not an address"],
        ["https://example.com/proxy.pac", "unreadable", "Not an address"],
        ["127.0.0.1:99999", "unreadable", "Not an address"],
        ["socks5://127.0.0.1:0", "unreadable", "Not an address"],
        // Hosts no URL holds, which the core's HTTP client would throw on.
        ["192.168.1.300:8080", "unreadable", "Not an address"],
        ["http://a\\b:pw@10.0.0.2:8080", "unreadable", "Not an address"],
      ] as const)
        expect(yield* route(url)).toEqual({
          _tag: "invalid",
          problems: [
            {
              path: ["batch", 0, "patch", "value", "url"],
              code: "route_address",
              params: { why },
              message: `Not a proxy address Arroxy can use (${reason}); give one such as http://host:8080, socks5://host:1080 or host:8080`,
            },
          ],
        });
      expect(yield* settings.route).toEqual({ _tag: "direct" });
      for (const url of [
        "127.0.0.1:8080",
        "localhost:3128",
        "me:p%40ss@10.0.0.2:3128",
        "https://proxy.example:8443/",
        "SOCKS5H://127.0.0.1:1080",
        "http://[::1]:3128",
        "socks://127.0.0.1:1080",
      ]) {
        expect(yield* route(url)).toMatchObject({
          _tag: "done",
          results: [{ outcome: "changed" }],
        });
        expect(yield* settings.route).toEqual({ _tag: "proxy", url });
      }
    }),
);

// The wiring a running core has (daemon.ts): a VPN app turning its proxy on
// or off is followed with no restart, and the steps held on the route wake.
it.effect(
  "a change of this computer's proxy tells clients on the route's record, and wakes the steps held on the route while it follows the computer",
  () =>
    Effect.gen(function* () {
      const os: { proxy: ComputerProxy } = { proxy: clash };
      let clock = 1_000_000 as Micros;
      const woken = { n: 0 };
      const { settings, one, hub } = yield* setupOn("other", undefined, undefined, undefined, {
        computerProxy: (changed) =>
          cachedComputerProxy(
            async () => os.proxy as never,
            Effect.sync(() => clock),
            changed,
          ),
        routeChanged: Effect.sync(() => void woken.n++),
      });
      expect(yield* settings.route).toEqual(viaClash);
      const from = hub.current();
      os.proxy = { _tag: "none" };
      clock = (clock + FRESH) as Micros;
      expect(yield* settings.route).toEqual({ _tag: "direct" });
      // The read's own fiber tells them, once it has answered.
      yield* Effect.yieldNow;
      const told = yield* Stream.runCollect(Stream.take((yield* hub.since(from))!, 1));
      expect(
        [...told].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag)),
      ).toEqual(["setting:route"]);
      expect(woken.n).toBe(1);
      // A route the user typed doesn't follow it: clients hear, no step wakes.
      yield* one([
        { ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "direct" } } },
      ]);
      os.proxy = clash;
      clock = (clock + FRESH) as Micros;
      yield* settings.settingRecord("route");
      yield* Effect.yieldNow;
      expect(woken.n).toBe(1);
    }),
);

it.effect(
  "a setting the user set offers Unset, which puts it back to what Arroxy ships, unless the setting changed since it was read",
  () =>
    Effect.gen(function* () {
      const { one, setting, run } = yield* setup;
      expect((yield* setting("load_limit")).actions).toEqual([]);
      yield* one([{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 7 } }]);
      const stale = yield* setting("load_limit");
      expect(stale.actions.map((a) => a.code)).toEqual(["unset"]);
      // Read before another change: it puts back nothing.
      yield* one([{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 9 } }]);
      expect((yield* run(stale.actions[0]))[0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect(yield* setting("load_limit")).toMatchObject({ spec: { value: 9 } });
      const set = yield* setting("load_limit");
      expect((yield* run(set.actions[0]))[0]?.outcome).toBe("changed");
      expect(yield* setting("load_limit")).toMatchObject({ spec: {}, userSet: false, actions: [] });
    }),
);

it.effect("refuses a write read before a setting was unset and set again", () =>
  Effect.gen(function* () {
    const { one } = yield* setup;
    const route = (url: string, revision?: string) =>
      one([
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url } },
          ...(revision === undefined ? {} : { revision }),
        },
      ]);
    const read = yield* route("http://127.0.0.1:9");
    yield* one([{ ref: { _tag: "setting", key: "route" }, patch: { value: null } }]);
    yield* route("http://127.0.0.1:10");
    expect(yield* route("http://127.0.0.1:11", read.revision)).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "changed_since" }],
    });
  }),
);

it.effect(
  "hands Host the slots, the speed limit and usage reports, a slot left unset as it ships",
  () =>
    Effect.gen(function* () {
      const { settings, one, setting } = yield* setup;
      const set = (key: string, value: number | boolean) =>
        one([{ ref: { _tag: "setting", key }, patch: { value } }]);
      expect((yield* set("slots.network", 3)).outcome).toBe("changed");
      expect((yield* set("speed_limit", 1_000_000)).outcome).toBe("changed");
      // A slot with no shipped value is left out, for Host's automatic;
      // usage reports ship unset, and Host reads only the user's answer:
      // none, until one is written.
      expect(yield* settings.host).toEqual({
        slots: { network: 3, probe: 2 },
        speedLimit: 1_000_000,
        ownTools: {},
        ownToolsSince: {},
      });
      expect(yield* setting("usage_reports")).toMatchObject({ userSet: false });
      expect(yield* setting("usage_reports")).not.toHaveProperty("shipped");
      expect((yield* set("usage_reports", false)).outcome).toBe("changed");
      expect(yield* settings.host).toMatchObject({ usageReports: false });
      expect((yield* set("usage_reports", true)).outcome).toBe("changed");
      expect(yield* settings.host).toMatchObject({ usageReports: true });
      yield* one([{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value: null } }]);
      expect(yield* settings.host).not.toHaveProperty("usageReports");
      expect(yield* setting("slots.probe")).toMatchObject({ shipped: 2, userSet: false });
      // The load limit ships as old Arroxy's.
      expect(yield* setting("load_limit")).toMatchObject({ shipped: 100, userSet: false });
    }),
);

// A user's own key for a site is a secret: any client reads whether it is
// set and nothing of it, and setting or unsetting it tells Sites, which ends
// the shared key's spent allowances, once the change is saved.
it.effect(
  "a site's own key is served as set or not set, never its value, and each saved change of it names the site",
  () =>
    Effect.gen(function* () {
      const changed: Array<string> = [];
      const { settings, one, write, setting } = yield* setupOn("other", undefined, (site) =>
        Effect.sync(() => void changed.push(site)),
      );
      expect(yield* setting("site_key.tumblr")).toMatchObject({ userSet: false, spec: {} });
      // A batch refused whole saves no key and names no site.
      expect(
        yield* write(
          [
            { ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: "S3CRET-KEY" } },
            { ref: { _tag: "setting", key: "speed_limit" }, patch: { value: 9000 }, revision: "9" },
          ],
          { atomic: true },
        ),
      ).toMatchObject({ _tag: "stale" });
      expect(yield* settings.siteKey("tumblr")).toBeUndefined();
      expect(changed).toEqual([]);
      expect(
        (yield* one([
          { ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: "S3CRET-KEY" } },
        ])).outcome,
      ).toBe("changed");
      const set = yield* setting("site_key.tumblr");
      expect(set).toMatchObject({ userSet: true, spec: {} });
      expect(JSON.stringify(set)).not.toContain("S3CRET-KEY");
      expect(yield* settings.siteKey("tumblr")).toBe("S3CRET-KEY");
      yield* one([{ ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: null } }]);
      expect(yield* settings.siteKey("tumblr")).toBeUndefined();
      expect(changed).toEqual(["tumblr", "tumblr"]);
    }),
);

it.effect(
  "shows usage reports as on or off by what the place does until the user answers, then by the answer",
  () =>
    Effect.gen(function* () {
      let onByDefault = false;
      const { one, setting } = yield* setupOn("other", () => onByDefault);
      const answer = (value: boolean | null) =>
        one([{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value } }]);
      // A place that asks: the switch reads off, not answered.
      expect(yield* setting("usage_reports")).toMatchObject({ shipped: false, userSet: false });
      // The place changes, as when a newer list or the OS read says so.
      onByDefault = true;
      expect(yield* setting("usage_reports")).toMatchObject({ shipped: true, userSet: false });
      // An answer is the user's, whatever the place does.
      yield* answer(false);
      expect(yield* setting("usage_reports")).toMatchObject({
        userSet: true,
        spec: { value: false },
      });
      yield* answer(null);
      expect(yield* setting("usage_reports")).toMatchObject({ shipped: true, userSet: false });
    }),
);

// Bug: a setting Arroxy ships unset said nothing of what unset means, so
// each client worded it itself: the window "No limit" or "Automatic", the
// command line "not set".
it.effect(
  "says what each setting left unset means, as its shipped value or in words where none says it, and usage reports as not answered where the place asks",
  () =>
    Effect.gen(function* () {
      let onByDefault = false;
      const { one, setting } = yield* setupOn("other", () => onByDefault);
      // What the core does with each left unset (values.ts' comments, host.ts'
      // automatic slots, sites.ts' each tool's own connections and the
      // downloader's shared key, signins.ts reading no browser).
      for (const [key, unset] of [
        ["speed_limit", "no_limit"],
        ["slots.network", "automatic"],
        ["slots.cpu", "automatic"],
        ["slots.gpu", "automatic"],
        ["slots.upload", "automatic"],
        ["connections", "automatic"],
        ["tools.ffmpeg", "arroxys"],
        ["tools.yt-dlp", "arroxys"],
        ["encoders", "arroxys"],
        ["site_key.tumblr", "shared"],
        ["cookies_file", "none"],
        ["browser", "none"],
      ] as const) {
        const r = yield* setting(key);
        expect([key, r["unset"], r["shipped"]]).toEqual([key, unset, undefined]);
      }
      // The encoder ships Automatic, as Convert reads it unset.
      expect(yield* setting("encoder")).toMatchObject({ shipped: "auto" });
      expect(yield* setting("encoder")).not.toHaveProperty("unset");
      // A setting this core doesn't act on means nothing yet.
      expect(yield* setting("incoming_port")).not.toHaveProperty("unset");
      // Every other setting says it by its shipped value, so each one a
      // client shows says one or the other.
      for (const key of ["route", "gentle", "slots.probe", "load_limit", "remove_done"] as const)
        expect(yield* setting(key)).not.toHaveProperty("unset");
      for (const key of settingKeys.filter((k) => !notBuiltSettings.has(k))) {
        const r = yield* setting(key);
        expect([key, r["shipped"] !== undefined || r["unset"] !== undefined]).toEqual([key, true]);
      }
      // Usage reports where the place asks: off, and not answered.
      expect(yield* setting("usage_reports")).toMatchObject({
        shipped: false,
        unset: "unanswered",
      });
      onByDefault = true;
      expect(yield* setting("usage_reports")).not.toHaveProperty("unset");
      // An answer ends `unanswered`; any other meaning stays beside the
      // user's value.
      onByDefault = false;
      yield* one([{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value: false } }]);
      yield* one([{ ref: { _tag: "setting", key: "speed_limit" }, patch: { value: 1_000_000 } }]);
      expect(yield* setting("usage_reports")).not.toHaveProperty("unset");
      expect(yield* setting("speed_limit")).toMatchObject({ unset: "no_limit" });
    }),
);

it.effect(
  "a tool's own file is set only from the core's computer and only to a file that runs, its write telling what it costs first; anyone may unset it",
  () =>
    Effect.gen(function* () {
      const { settings, one } = yield* setup;
      const ref = { _tag: "setting", key: "tools.yt-dlp" } as const;
      const file = path.join(os.tmpdir(), "own", "yt-dlp");
      const fromPhone = (value: string | null) =>
        Effect.map(
          settings.write([{ ref, patch: { value } }], {
            dryRun: false,
            who: { device: "d_phone", client: "phone" },
            at: 9_000_000,
          }),
          (w) => (w._tag === "done" ? w.results[0] : w),
        );
      // A paired device can't point the core at a program to run, and is
      // told the command that sets it on the core's computer.
      expect(yield* fromPhone("/opt/own/yt-dlp")).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "this_device_only",
            params: { command: "arroxy setting set tools.yt-dlp --value /opt/own/yt-dlp" },
          },
        ],
      });
      expect(yield* one([{ ref, patch: { value: "yt-dlp" } }])).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_a_tool_file", params: { path: "yt-dlp", why: "relative" } }],
      });
      // A dry run tells the cost before anything changes, offering no way
      // back from what it didn't set; the write offers it.
      const told = yield* one([{ ref, patch: { value: file } }], { dryRun: true });
      expect(told).toMatchObject({
        outcome: "changed",
        notices: [{ code: "own_tool", params: { tool: "yt-dlp", path: file }, actions: [] }],
      });
      expect(told.notices[0]?.message).toContain("doesn't update");
      expect((yield* settings.host).ownTools).toEqual({});
      expect(yield* one([{ ref, patch: { value: file } }])).toMatchObject({
        outcome: "changed",
        notices: [
          {
            code: "own_tool",
            actions: [
              {
                code: "reset_tool",
                call: { _tag: "edit", batch: [{ ref, patch: { value: null } }] },
              },
            ],
          },
        ],
      });
      // Host tells since when, a later start included.
      expect(yield* settings.host).toMatchObject({
        ownTools: { "yt-dlp": file },
        // The write that set it, the test's fourth on its clock.
        ownToolsSince: { "yt-dlp": 4_000_000 },
      });
      expect(yield* fromPhone(null)).toMatchObject({ outcome: "changed" });
      expect((yield* settings.host).ownTools).toEqual({});
    }),
);

it.effect(
  "refuses a setting not built, and says so in its record, whose Unset clears a value a newer Arroxy left on it",
  () =>
    Effect.gen(function* () {
      const { one, setting, run, sql } = yield* setup;
      expect(
        yield* one([{ ref: { _tag: "setting", key: "incoming_port" }, patch: { value: 6881 } }]),
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "not_built" }] });
      expect(yield* setting("incoming_port")).toMatchObject({ notBuilt: true, spec: {} });
      for (const key of ["route", "slots.probe", "gentle", "load_limit", "start_at_login"] as const)
        expect(yield* setting(key), key).not.toHaveProperty("notBuilt");
      // A newer Arroxy that acts on it set it, and this one opened the same
      // database: a setting's value needs no schema change.
      yield* sql`INSERT INTO settings_values (key, value, at, revision)
        VALUES ('incoming_port', '6881', 1, 1)`;
      const left = yield* setting("incoming_port");
      expect(left.actions.map((a) => a.code)).toEqual(["unset"]);
      expect((yield* run(left.actions[0]))[0]?.outcome).toBe("changed");
      expect(yield* setting("incoming_port")).toMatchObject({ notBuilt: true, spec: {} });
    }),
);

// What another module offers on a setting's record may not be known
// yet, as the browser profiles before Sign-ins' first look ends.
it.effect(
  "a setting's record says its offer is pending while the module that offers on it says so, beside what it offers",
  () =>
    Effect.gen(function* () {
      const dir = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-settings-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const db = yield* openDatabase(dir, 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const pick = { code: "use_browser", params: { browser: "safari" }, message: "Use Safari" };
      const settings = makeSettings(db.sql, yield* makeHub, {
        offered: (key) =>
          Effect.succeed(key === "browser" ? { actions: [pick], pending: true } : { actions: [] }),
      });
      const browser = yield* settings.settingRecord("browser");
      expect(Result.isSuccess(decodeStrict(AnyRecord, browser))).toBe(true);
      expect(browser).toMatchObject({ pending: true, actions: [pick] });
      expect(yield* settings.settingRecord("cookies_file")).not.toHaveProperty("pending");
    }),
);

// Sign-ins shows what every site follows unless one is set for it.
it.effect(
  "the sign-in mode every site follows ships as Automatic and downloads use the sign-in only when a site requires it, which their records show, the mode's listing what every site may share: the best source, Explore, the cookies file and Never, never the local browser",
  () =>
    Effect.gen(function* () {
      const { setting } = yield* setup;
      expect(yield* setting("sign_in_mode")).toMatchObject({
        shipped: "auto",
        userSet: false,
        values: ["auto", "explore", "file", "off"],
      });
      expect(yield* setting("sign_in_use")).toMatchObject({ shipped: "needed", userSet: false });
    }),
);

// Start at login is the core's, so every client shows the same value.
it.effect("start at login ships off and keeps what's set", () =>
  Effect.gen(function* () {
    const { one, setting } = yield* setup;
    expect(yield* setting("start_at_login")).toMatchObject({ shipped: false, userSet: false });
    expect(
      yield* one([{ ref: { _tag: "setting", key: "start_at_login" }, patch: { value: true } }]),
    ).toMatchObject({ outcome: "changed" });
    expect(yield* setting("start_at_login")).toMatchObject({
      spec: { value: true },
      userSet: true,
    });
  }),
);

// The core says why the app can't apply Start at login, so every
// client shows it; the app applies it wherever none is given.
it.effect(
  "start at login's record says why the app can't apply it on this computer, and no other setting's does",
  () =>
    Effect.gen(function* () {
      const dir = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-settings-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const db = yield* openDatabase(dir, 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const settings = makeSettings(db.sql, yield* makeHub, { loginUnsupported: "sandboxed" });
      const login = yield* settings.settingRecord("start_at_login");
      expect(Result.isSuccess(decodeStrict(AnyRecord, login))).toBe(true);
      expect(login).toMatchObject({ unsupported: "sandboxed" });
      expect(yield* settings.settingRecord("sign_in_use")).not.toHaveProperty("unsupported");
      const { setting } = yield* setup;
      expect(yield* setting("start_at_login")).not.toHaveProperty("unsupported");
    }),
);

it.effect("keeps a device's preferences and locale, and the language an add resolves", () =>
  Effect.gen(function* () {
    const { settings, device, one, sql } = yield* setup;
    // Bug: a C or POSIX locale was taken as the device's language.
    for (const locale of ["C", "POSIX", "C.UTF-8"]) {
      yield* one([{ ref: { _tag: "device", id: device }, patch: { locale } }]);
      expect(yield* settings.languageOf(device), locale).toBeUndefined();
    }
    yield* one([
      {
        ref: { _tag: "device", id: device },
        patch: { locale: "uk-UA", theme: "dark", clipboardWatch: false },
      },
    ]);
    expect(yield* settings.languageOf(device)).toBe("uk-UA");
    yield* one([{ ref: { _tag: "device", id: device }, patch: { language: "en-GB" } }]);
    expect(yield* settings.languageOf(device)).toBe("en-GB");
    // An empty language, as a client once wrote for "Like the system", is
    // unset: the locale its app reports applies.
    yield* one([{ ref: { _tag: "device", id: device }, patch: { language: "" } }]);
    expect(yield* settings.languageOf(device)).toBe("uk-UA");
    expect(yield* settings.deviceRecord(device, "other")).not.toHaveProperty("spec.language");
    // Writing it again changes nothing, so the revision stays.
    expect(
      yield* one([{ ref: { _tag: "device", id: device }, patch: { language: "" } }]),
    ).toMatchObject({ outcome: "unchanged" });
    // A row an older client wrote holds "", and reads the same.
    yield* sql`UPDATE settings_devices SET language = '' WHERE id = ${device}`;
    expect(yield* settings.languageOf(device)).toBe("uk-UA");
    expect(yield* settings.deviceRecord(device, "other")).not.toHaveProperty("spec.language");
    yield* one([{ ref: { _tag: "device", id: device }, patch: { language: "en-GB" } }]);
    // The locale its app reports as a session opens is the device's too.
    yield* settings.localeReported(device, "pl-PL");
    const rec = yield* settings.deviceRecord(device, "other");
    expect(rec).toMatchObject({
      spec: { locale: "pl-PL", theme: "dark", clipboardWatch: false, language: "en-GB" },
      thisSession: false,
    });
    expect(rec).not.toHaveProperty("activeProfileStamp");
    expect(Result.isSuccess(decodeStrict(AnyRecord, rec))).toBe(true);
  }),
);

// A session's open reports its app's locale every time; only a new one
// changes the device's record, so only then do clients read it again.
it.effect("tells the hub of a device's reported locale only when it changed", () =>
  Effect.gen(function* () {
    const { hub, settings, device } = yield* setup;
    const from = hub.current();
    yield* settings.localeReported(device, "pl-PL");
    yield* settings.localeReported(device, "pl-PL");
    expect(hub.current() - from).toBe(1);
    const got = yield* Stream.runCollect(Stream.take((yield* hub.since(from))!, 1));
    expect(
      [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag)),
    ).toEqual([`device:${device}`]);
  }),
);

// A client shows a preference no one set as Arroxy ships it, which
// only the core says, as old Arroxy ships them.
it.effect(
  "shows a device's unset preferences as shipped, keeps a typed hotkey, and reads a stored one the contract now refuses as unset",
  () =>
    Effect.gen(function* () {
      const { settings, device, one, sql } = yield* setup;
      const before = yield* settings.deviceRecord(device, device);
      expect(before).toMatchObject({
        spec: {},
        shipped: {
          theme: "system",
          clipboardWatch: true,
          closeToTray: true,
          hotkeyOn: true,
          hotkey: { key: "D", modifiers: ["primary", "shift"] },
          zoom: 100,
          notifications: true,
          searchEngine: "duckduckgo",
        },
      });
      const ref = { _tag: "device", id: device };
      const hotkey = { key: "K", modifiers: ["primary", "alt"] };
      expect(
        yield* one([
          {
            ref,
            patch: {
              hotkey,
              zoom: 125,
              notifications: false,
              hotkeyOn: false,
              searchEngine: "brave",
            },
          },
        ]),
      ).toMatchObject({ outcome: "changed" });
      const rec = yield* settings.deviceRecord(device, device);
      expect(rec).toMatchObject({
        spec: {
          hotkey: { key: "K", modifiers: ["alt", "primary"] },
          zoom: 125,
          notifications: false,
          hotkeyOn: false,
          searchEngine: "brave",
        },
      });
      expect(Result.isSuccess(decodeStrict(AnyRecord, rec))).toBe(true);
      // The same shortcut, its modifiers in another order, changes nothing.
      expect(yield* one([{ ref, patch: { hotkey } }])).toMatchObject({ outcome: "unchanged" });
      // Unset, it is the shipped one again.
      yield* one([{ ref, patch: { hotkey: null } }]);
      expect((yield* settings.deviceRecord(device, device))?.spec).not.toHaveProperty("hotkey");
      // Option and K, which an older core took and the core now refuses as
      // keys other apps need: Arroxy's keys again.
      yield* sql`UPDATE settings_devices SET hotkey = '{"key":"K","modifiers":["alt"]}'`;
      const old = yield* settings.deviceRecord(device, device);
      expect(old?.spec).not.toHaveProperty("hotkey");
      expect(Result.isSuccess(decodeStrict(AnyRecord, old))).toBe(true);
    }),
);

// What only one OS refuses of a shortcut is the core's, by its own
// OS, for its own device: the app beside it registers that one's keys.
it.effect(
  "the core's own device refuses Ctrl+Alt on Windows, where it types as AltGr, and Cmd+Shift with 3, 4 or 5 on macOS, where they take screenshots, and reads a stored one as unset; the other OS, and another device, take them",
  () =>
    Effect.gen(function* () {
      const rows = [
        [
          "windows",
          { key: "K", modifiers: ["alt", "primary"] },
          "altGr",
          "Ctrl and Alt together type characters on Windows, as AltGr",
          "mac",
        ],
        ...(["3", "4", "5"] as const).map(
          (key) =>
            [
              "mac",
              { key, modifiers: ["primary", "shift"] },
              "screenshot",
              "macOS takes screenshots with Cmd, Shift and 3, 4 or 5",
              "windows",
            ] as const,
        ),
      ] as const;
      for (const [hotkeyOs, hotkey, why, reason, other] of rows) {
        const { settings, device, write, sql } = yield* setupOn(hotkeyOs);
        const ref = { _tag: "device", id: device };
        expect(yield* write([{ ref, patch: { hotkey } }])).toMatchObject({
          _tag: "invalid",
          problems: [
            {
              path: ["batch", 0, "patch", "hotkey"],
              code: "hotkey_os_keys",
              params: { why },
              message: `Not keys this computer's shortcut may take: ${reason}`,
            },
          ],
        });
        yield* sql`UPDATE settings_devices SET hotkey = ${JSON.stringify(hotkey)}`;
        expect((yield* settings.deviceRecord(device, device))?.spec).not.toHaveProperty("hotkey");
        // A paired device's own OS is unknown to the core.
        yield* sql`INSERT INTO settings_devices (id, name, active_profile) VALUES ('d-phone', 'Phone', 'builtin.1080p')`;
        const phone = { _tag: "device", id: "d-phone" };
        expect(yield* write([{ ref: phone, patch: { hotkey } }])).toMatchObject({
          _tag: "done",
          results: [{ outcome: "changed" }],
        });
        expect((yield* settings.deviceRecord("d-phone", device))?.spec["hotkey"]).toEqual(hotkey);
        const there = yield* setupOn(other);
        expect(
          yield* there.write([{ ref: { _tag: "device", id: there.device }, patch: { hotkey } }]),
        ).toMatchObject({ _tag: "done", results: [{ outcome: "changed" }] });
      }
    }).pipe(Effect.scoped),
);

// Which preferences Restore puts back is the core's, so every client
// restores the same ones; the device's name, its profile and the locale its
// app reports stay.
it.effect(
  "a device's Restore, offered while a preference is set, puts them all back at the revision read, keeping its name, profile and locale",
  () =>
    Effect.gen(function* () {
      const { settings, device, one, run, setActive } = yield* setup;
      const ref = { _tag: "device", id: device };
      const restoreOf = Effect.map(settings.deviceRecord(device, device), (d) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, d))).toBe(true);
        expect(strayActions(d)).toEqual([]);
        return d!.actions.find((a) => a.code === "unset");
      });
      yield* setActive("builtin.1080p");
      yield* one([{ ref, patch: { name: "Desk", locale: "pl-PL" } }]);
      expect(yield* restoreOf).toBeUndefined();
      const prefs = {
        theme: "dark",
        language: "uk",
        clipboardWatch: false,
        closeToTray: false,
        hotkeyOn: false,
        hotkey: { key: "K", modifiers: ["alt", "primary"] },
        zoom: 150,
        notifications: false,
        searchEngine: "youtube",
      };
      yield* one([{ ref, patch: prefs }]);
      const restore = yield* restoreOf;
      expect(restore).toBeDefined();

      // Read before a change, it puts back nothing: the change wasn't seen.
      yield* one([{ ref, patch: { zoom: 175 } }]);
      expect(yield* run(restore)).toMatchObject([{ skipped: [{ code: "changed_since" }] }]);
      expect((yield* settings.deviceRecord(device, device))?.spec).toMatchObject({
        ...prefs,
        zoom: 175,
      });

      expect(yield* run(yield* restoreOf)).toMatchObject([{ outcome: "changed" }]);
      expect((yield* settings.deviceRecord(device, device))?.spec).toEqual({
        name: "Desk",
        activeProfile: "builtin.1080p",
        locale: "pl-PL",
      });
      expect(yield* restoreOf).toBeUndefined();
    }),
);

it.effect(
  "sets a device's profile, refusing one that doesn't exist; a new device starts on 1080p video",
  () =>
    Effect.gen(function* () {
      const { settings, device, setActive } = yield* setup;
      expect(yield* setActive("nope")).toMatchObject({ skipped: [{ code: "not_found" }] });
      expect(yield* settings.activeProfile(device)).toBe("builtin.1080p");
      expect((yield* setActive("builtin.1080p")).outcome).toBe("unchanged");
      expect((yield* setActive("builtin.720p")).outcome).toBe("changed");
      expect(yield* settings.activeProfile(device)).toBe("builtin.720p");
      expect(yield* settings.deviceIds({ profile: ["builtin.720p"] })).toEqual([device]);
      expect(yield* settings.deviceIds({ profile: ["builtin.1080p"] })).toEqual([]);
    }),
);

it.effect("your defaults' record names the rows the device's profile sets too", () =>
  Effect.gen(function* () {
    const { settings, device, one, profile, setActive } = yield* setup;
    yield* one([
      {
        ref: { _tag: "defaults" },
        patch: { choices: { "quality.height": 480, "quality.frameRate": 30 } },
      },
    ]);
    // 1080p video sets the height only.
    expect((yield* settings.defaultsRecord(undefined, device)).overridden).toEqual([
      { choice: "quality.height", profile: "builtin.1080p", value: 1080 },
    ]);
    // Another device, a library type's defaults and a call with no device name none.
    expect((yield* settings.defaultsRecord()).overridden).toBeUndefined();
    yield* profile("mine", { new: true, name: "Mine", choices: { "quality.frameRate": 60 } });
    yield* setActive("mine");
    expect((yield* settings.defaultsRecord(undefined, device)).overridden).toEqual([
      { choice: "quality.frameRate", profile: "mine", value: 60 },
    ]);
    // An older core's `compatible`, in either, is H.264 with Convert on.
    yield* one([
      { ref: { _tag: "defaults" }, patch: { choices: { "quality.codec": "compatible" } } },
    ]);
    yield* profile("old", { new: true, name: "Old", choices: { "quality.codec": "compatible" } });
    yield* setActive("old");
    expect((yield* settings.defaultsRecord(undefined, device)).overridden).toEqual([
      { choice: "quality.codec", profile: "old", value: "h264" },
      { choice: "convert.missing", profile: "old", value: true },
    ]);
  }),
);

it.effect("refuses an edit to a device it doesn't know, naming the nearest", () =>
  Effect.gen(function* () {
    const { device, one } = yield* setup;
    expect(
      yield* one([{ ref: { _tag: "device", id: "d_missing" }, patch: { name: "x" } }]),
    ).toMatchObject({
      skipped: [{ code: "not_found", nearest: [{ _tag: "device", id: device }] }],
    });
  }),
);

it.effect("tells the hub what changed, once the batch commits", () =>
  Effect.gen(function* () {
    const { hub, device, profile, one, remove, setActive } = yield* setup;
    const from = hub.current();
    yield* profile("mine", { new: true, name: "Mine" });
    yield* one([
      { ref: { _tag: "defaults", libraryType: "music" }, patch: { choices: { kind: "audio" } } },
    ]);
    yield* one([{ ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "direct" } } }]);
    yield* setActive("mine");
    yield* remove("mine");
    yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { kind: "audio" } } }], {
      dryRun: true,
    });
    const count = hub.current() - from;
    const got = yield* Stream.runCollect(Stream.take((yield* hub.since(from))!, count));
    const told = [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag));
    // A defaults write tells every profile again: its Make this your default
    // rows read the defaults, and the profile's own record doesn't change.
    const afterDefaults = told.indexOf("setting:route");
    expect(told.slice(0, 2)).toEqual(["profile:mine", "defaults:music"]);
    const retold = told.slice(2, afterDefaults);
    expect(retold.every((e) => e.startsWith("profile:"))).toBe(true);
    expect(retold).toEqual(expect.arrayContaining(["profile:mine", "profile:builtin.720p"]));
    expect(told.slice(afterDefaults)).toEqual([
      "setting:route",
      // A device's profile change, and the removal that moves it, tell your defaults
      // too: their record names the rows the device's profile sets.
      `device:${device}`,
      "defaults:",
      `device:${device}`,
      "defaults:",
      "profile:mine",
    ]);
  }),
);

// ---- Profile groups (settings.ts, "Profile groups").

const video = "builtin.video";
const yours = "builtin.yours";

it.effect(
  "a fresh core lists the built-ins in Video, For TVs and Other, by what they make, and a new profile in Yours",
  () =>
    Effect.gen(function* () {
      const { settings, profile, record, groups } = yield* setup;
      expect(yield* groups()).toEqual([
        "builtin.video Video",
        "builtin.tvs For TVs",
        "builtin.other Other",
        "builtin.yours Yours",
      ]);
      const inGroup = (group: string, state = ["active"]) =>
        settings.profileKeys({ group: [group], state });
      expect(yield* inGroup(video)).toEqual([
        "builtin.best",
        "builtin.2160p",
        "builtin.1440p",
        "builtin.1080p",
        "builtin.720p",
        "builtin.480p",
      ]);
      expect(yield* inGroup(video, ["removed"])).toEqual(["builtin.240p", "builtin.144p"]);
      expect(yield* inGroup("builtin.tvs")).toEqual([
        "builtin.tv_1080p",
        "builtin.tv_720p",
        "builtin.tv_480p",
      ]);
      expect(yield* inGroup("builtin.other")).toEqual([
        "builtin.share",
        "builtin.audio",
        "builtin.subtitles",
        "builtin.everything",
        "builtin.images",
        "builtin.documents",
      ]);
      expect(yield* inGroup("builtin.other", ["removed"])).toEqual(["builtin.no_sound"]);
      yield* profile("mine", { new: true, name: "Mine" });
      expect(yield* inGroup(yours)).toEqual(["mine"]);
      // The group it is in, always said; its spec names none while it is
      // where it started.
      expect(yield* record("mine")).toMatchObject({ group: yours, spec: { name: "Mine" } });
      expect((yield* record("mine")).spec).not.toHaveProperty("group");
      expect((yield* record("builtin.tv_720p")).group).toBe("builtin.tvs");
    }),
);

it.effect(
  "removing a user's group sends its profiles back to their starting groups, bumping their revisions, and its Undo puts the group and its profiles back",
  () =>
    Effect.gen(function* () {
      const { group, profile, record, removeGroup, groups, run } = yield* setup;
      yield* group("kids", { new: true, name: "Kids", place: { after: "builtin.tvs" } });
      yield* profile("mine", { new: true, name: "Mine" });
      yield* profile("mine", { group: "kids" });
      yield* profile("builtin.720p", { group: "kids" });
      const before = {
        mine: Number((yield* record("mine")).revision),
        tv: Number((yield* record("builtin.720p")).revision),
      };
      const removed = yield* removeGroup("kids");
      expect(removed.outcome).toBe("removed");
      expect(yield* groups()).not.toContain("kids Kids");
      expect(yield* record("mine")).toMatchObject({
        group: yours,
        revision: String(before.mine + 1),
      });
      expect(yield* record("builtin.720p")).toMatchObject({
        group: video,
        revision: String(before.tv + 1),
      });
      const [again, placed, ...back] = yield* run(removed.actions![0]);
      expect(again!.outcome).toBe("created");
      expect(placed!.outcome).toBe("changed");
      expect(back.map((r) => r!.outcome)).toEqual(["changed", "changed"]);
      expect(yield* groups()).toEqual([
        "builtin.video Video",
        "builtin.tvs For TVs",
        "kids Kids",
        "builtin.other Other",
        "builtin.yours Yours",
      ]);
      expect((yield* record("mine")).group).toBe("kids");
      expect((yield* record("builtin.720p")).group).toBe("kids");
    }),
);

it.effect(
  "a group removal's Undo leaves a profile changed since where it is, places the group last when the group it stood after is gone, and is refused while another group has its name",
  () =>
    Effect.gen(function* () {
      const { group, profile, record, removeGroup, groups, run } = yield* setup;
      yield* group("a", { new: true, name: "A" });
      yield* group("kids", { new: true, name: "Kids" });
      yield* profile("mine", { new: true, name: "Mine", group: "kids" });
      yield* profile("builtin.720p", { group: "kids" });
      const removed = yield* removeGroup("kids");
      yield* profile("mine", { name: "Mine, renamed" });
      yield* removeGroup("a");
      const undone = yield* run(removed.actions![0]);
      expect(undone.find((r) => (r!.ref as { key?: string }).key === "mine")).toMatchObject({
        skipped: [{ code: "changed_since" }],
      });
      expect((yield* record("mine")).group).toBe(yours);
      expect((yield* record("builtin.720p")).group).toBe("kids");
      expect((yield* groups()).at(-1)).toBe("kids Kids");
      // Another group took its name: the user renames that one first.
      const again = yield* removeGroup("kids");
      yield* group("other", { new: true, name: "Kids" });
      const refused = yield* run(again.actions![0]);
      expect(refused[0]).toMatchObject({ skipped: [{ code: "group_name_taken" }] });
      expect((yield* record("builtin.720p")).group).toBe(video);
    }),
);

it.effect("a starting group can't be removed, and offers no Remove", () =>
  Effect.gen(function* () {
    const { group, groupRecord, removeGroup } = yield* setup;
    expect(yield* removeGroup(yours)).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "starting_group_kept" }],
    });
    expect((yield* groupRecord(yours)).actions.map((a) => a.code)).not.toContain("remove");
    yield* group("kids", { new: true, name: "Kids" });
    expect((yield* groupRecord("kids")).actions.map((a) => a.code)).toContain("remove");
  }),
);

it.effect(
  "refuses a group name another group shows, case and spaces aside, a starting group's own name included, and names a new group itself",
  () =>
    Effect.gen(function* () {
      const { group, groups } = yield* setup;
      yield* group("kids", { new: true, name: "Kids" });
      const taken = (name: string) => ({
        outcome: "refused",
        skipped: [{ code: "group_name_taken", params: { name }, path: ["patch", "name"] }],
      });
      expect(yield* group("b", { new: true, name: "  kids " })).toMatchObject(taken("Kids"));
      expect(yield* group("b", { new: true, name: "VIDEO" })).toMatchObject(taken("Video"));
      // Renamed, a starting group's own name is free; unset again, it is taken.
      yield* group(video, { name: "Clips" });
      expect((yield* group("b", { new: true, name: "Video" })).outcome).toBe("created");
      expect(yield* group(video, { name: null })).toMatchObject(taken("Video"));
      // A user's group has a name; a starting group's falls back to its own.
      expect(yield* group("b", { name: null })).toMatchObject({
        skipped: [{ code: "not_settable", path: ["patch", "name"] }],
      });
      yield* group(undefined, {});
      yield* group(undefined, {});
      expect((yield* groups()).slice(-2).map((g) => g.split(" ").slice(1).join(" "))).toEqual([
        "New group",
        "New group 2",
      ]);
    }),
);

it.effect("places groups before, after, first and last, and Move up and down step among them", () =>
  Effect.gen(function* () {
    const { group, groupRecord, groups, run } = yield* setup;
    yield* group("a", { new: true, name: "A" });
    yield* group("b", { new: true, name: "B", place: "first" });
    const order = () => Effect.map(groups(), (g) => g.map((x) => x.split(" ")[0]).join(" "));
    const v = video,
      t = "builtin.tvs",
      o = "builtin.other",
      y = yours;
    expect(yield* order()).toBe(`b ${v} ${t} ${o} ${y} a`);
    yield* group("a", { place: { before: t } });
    expect(yield* order()).toBe(`b ${v} a ${t} ${o} ${y}`);
    yield* group(y, { place: { after: "b" } });
    expect(yield* order()).toBe(`b ${y} ${v} a ${t} ${o}`);
    yield* group("b", { place: "last" });
    expect(yield* order()).toBe(`${y} ${v} a ${t} ${o} b`);
    expect(yield* group("a", { place: { after: "zz" } })).toMatchObject({
      skipped: [{ code: "not_found", params: { key: "zz" }, path: ["patch", "place"] }],
    });
    const codes = (key: string) =>
      Effect.map(groupRecord(key), (r) =>
        r.actions.map((x) => x.code).filter((c) => c.startsWith("move")),
      );
    expect(yield* codes(y)).toEqual(["move_down"]);
    expect(yield* codes("b")).toEqual(["move_up"]);
    const up = (yield* groupRecord(o)).actions.find((x) => x.code === "move_up");
    yield* run(up);
    expect(yield* order()).toBe(`${y} ${v} a ${o} ${t} b`);
  }),
);

it.effect("a removed profile keeps its group, and comes back in it", () =>
  Effect.gen(function* () {
    const { settings, group, profile, record, remove } = yield* setup;
    yield* group("kids", { new: true, name: "Kids" });
    yield* profile("mine", { new: true, name: "Mine", group: "kids" });
    yield* remove("mine");
    expect((yield* record("mine")).group).toBe("kids");
    expect(yield* settings.profileKeys({ group: ["kids"], state: ["removed"] })).toEqual(["mine"]);
    yield* profile("mine", { restore: true });
    expect((yield* record("mine")).group).toBe("kids");
  }),
);

it.effect(
  "Reset leaves a profile's group, a group alone isn't a change Reset undoes, and Duplicate keeps the source's group",
  () =>
    Effect.gen(function* () {
      const { group, profile, record, run } = yield* setup;
      yield* group("kids", { new: true, name: "Kids" });
      yield* profile("builtin.720p", { group: "kids", name: "Small" });
      yield* profile("builtin.720p", { reset: true });
      expect(yield* record("builtin.720p")).toMatchObject({
        group: "kids",
        modified: false,
        spec: { group: "kids" },
      });
      expect((yield* record("builtin.720p")).actions.map((a) => a.code)).not.toContain(
        "reset_profile",
      );
      const duplicate = (key: string) =>
        Effect.gen(function* () {
          const dup = (yield* record(key)).actions.find((a) => a.code === "duplicate_profile");
          const [made] = yield* run(dup);
          return yield* record((made!.created as { key: string }).key);
        });
      expect((yield* duplicate("builtin.720p")).group).toBe("kids");
      // A built-in's copy is the user's, which would start in Yours.
      expect(yield* duplicate("builtin.1080p")).toMatchObject({
        group: video,
        spec: { group: video },
      });
      // Its starting group named is stored unset, and a group that doesn't
      // exist is refused.
      yield* profile("builtin.720p", { group: video });
      expect(yield* record("builtin.720p")).toMatchObject({ group: video });
      expect((yield* record("builtin.720p")).spec).not.toHaveProperty("group");
      expect(yield* profile("builtin.720p", { group: "nope" })).toMatchObject({
        skipped: [{ code: "not_found", params: { key: "nope" }, path: ["patch", "group"] }],
      });
    }),
);

it.effect(
  "Move up and Move down move a profile within its group, stopping at its ends and stepping past hidden profiles",
  () =>
    Effect.gen(function* () {
      const { settings, record, remove, run } = yield* setup;
      const moves = (key: string) =>
        Effect.map(record(key), (r) => r.actions.filter((a) => String(a.code).startsWith("move")));
      const inVideo = () =>
        Effect.map(settings.profileKeys({ group: [video] }), (k) => k.join(" "));
      // Each end of a group stops there, though another group's profile
      // comes next in the one order.
      expect((yield* moves("builtin.best")).map((a) => a.code)).toEqual(["move_down"]);
      expect((yield* moves("builtin.480p")).map((a) => a.code)).toEqual(["move_up"]);
      expect((yield* moves("builtin.tv_480p")).map((a) => a.code)).toEqual(["move_up"]);
      expect((yield* moves("builtin.share")).map((a) => a.code)).toEqual(["move_down"]);
      expect(yield* moves("builtin.240p")).toEqual([]);
      yield* run((yield* moves("builtin.1080p"))[0]);
      expect(yield* inVideo()).toBe(
        "builtin.best builtin.2160p builtin.1080p builtin.1440p builtin.720p builtin.480p",
      );
      yield* remove("builtin.720p");
      yield* run((yield* moves("builtin.1440p")).find((a) => a.code === "move_down"));
      expect(yield* inVideo()).toBe(
        "builtin.best builtin.2160p builtin.1080p builtin.480p builtin.1440p",
      );
    }),
);

it.effect("a group's move tells of each other group whose Move up or Move down it changed", () =>
  Effect.gen(function* () {
    const { hub, group } = yield* setup;
    const from = hub.current();
    yield* group("builtin.other", { place: { before: "builtin.tvs" } });
    const count = hub.current() - from;
    const got = yield* Stream.runCollect(Stream.take((yield* hub.since(from))!, count));
    const told = [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag));
    expect(told.sort()).toEqual(
      ["video", "tvs", "other", "yours"].map((k) => `profile_group:builtin.${k}`).sort(),
    );
  }),
);

it.effect("a move tells of each other profile whose Move up or Move down it changed", () =>
  Effect.gen(function* () {
    const { hub, profile } = yield* setup;
    const from = hub.current();
    yield* profile("builtin.1080p", { place: { before: "builtin.1440p" } });
    const count = hub.current() - from;
    const got = yield* Stream.runCollect(Stream.take((yield* hub.since(from))!, count));
    const told = [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag));
    expect(told.sort()).toEqual(
      ["builtin.2160p", "builtin.1440p", "builtin.1080p", "builtin.720p"]
        .map((k) => `profile:${k}`)
        .sort(),
    );
  }),
);
