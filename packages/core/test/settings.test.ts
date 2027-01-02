import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { allowedOn, offIn, partsOff } from "@arroxy/contract/areas";
import { RefReport } from "@arroxy/contract/calls";
import { decodeStrict } from "@arroxy/contract/decode";
import { AnyRecord, strayActions } from "@arroxy/contract/records";
import type { HotkeyOs } from "@arroxy/contract/writes";
import { expect, it } from "@effect/vitest";
import { Effect, Result, Stream } from "effect";
import { makeFiles } from "../src/files.ts";
import { makeHub } from "../src/hub.ts";
import { toolsRoute } from "../src/routes.ts";
import { cachedComputerProxy, type ComputerProxy, FRESH } from "../src/computerProxy.ts";
import type { Micros } from "../src/time.ts";
import { profileSiteOfWord, siteRules } from "../src/sites.ts";
import type { Feedback } from "../src/feedback.ts";
import { makeVotes } from "../src/votes.ts";
import { connectionNames } from "../src/connections.ts";
import { type Item, makeSettings, type Obj, type Report, type Written } from "../src/settings.ts";
import { openFresh } from "./fresh.ts";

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
  follow?: Pick<
    Parameters<typeof makeSettings>[2] & object,
    | "off"
    | "connections"
    | "computerProxy"
    | "routeChanged"
    | "routeAnswers"
    | "statFile"
    | "ownToolCheck"
    | "toolChoices"
    | "toolStands"
  >,
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-settings-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const rules = siteRules({ fixture: false });
    const settings = makeSettings(db.sql, hub, {
      os: hotkeyOs,
      sites: {
        of: (w) => profileSiteOfWord(rules, w),
        hostsOf: rules.hostsOf,
        searchKeys: () => rules.searches.map((s) => s.key),
      },
      ...(reportsOnByDefault === undefined ? {} : { usageReportsOnByDefault: reportsOnByDefault }),
      ...(siteKeyChanged === undefined ? {} : { siteKeyChanged }),
      computerProxy: () => Effect.sync(() => computer.proxy),
      statFile: makeFiles().stat,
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
    const remove = (key: string, revision?: string, client = "renderer") =>
      Effect.map(
        settings.remove(
          [{ ref: { _tag: "profile", key }, ...(revision === undefined ? {} : { revision }) }],
          { ...opts(), who: { device, client } },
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
      dir,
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

// A cookies.txt file set where none is gives no sign-in and no word why,
// so the write says so at once.  A FIFO or a device is no file either, and
// the File source's read of one may never end; the refusal says which, so
// a person with something at that path isn't told nothing is there.
it.effect(
  "a cookies_file set to a path where nothing is is refused as nothing there, and a folder, a FIFO or a device as not a file, naming the path, keeping the file set before; a file there is taken",
  () =>
    Effect.gen(function* () {
      const { dir, one, setting } = yield* setup;
      const set = (value: string) =>
        one([{ ref: { _tag: "setting", key: "cookies_file" }, patch: { value } as never }]);
      const file = path.join(dir, "cookies.txt");
      fs.writeFileSync(file, "# Netscape HTTP Cookie File\n");
      expect((yield* set(file)).outcome).toBe("changed");
      // `mkfifo` and `/dev/zero` are POSIX's.
      const posix = process.platform === "win32" ? [] : [path.join(dir, "fifo"), "/dev/zero"];
      if (posix.length > 0) execFileSync("mkfifo", [posix[0]!]);
      for (const [there, why] of [
        [path.join(dir, "no-such.txt"), "missing"],
        [dir, "not_a_file"],
        ...posix.map((p) => [p, "not_a_file"] as const),
      ] as const)
        expect(yield* set(there)).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "no_file_at", params: { path: there, why }, path: ["patch", "value"] }],
        });
      expect((yield* setting("cookies_file"))["spec"]).toEqual({ value: file });
    }),
);

// A program runs with the person's rights, and on Windows a look at a server's
// address signs in to it; an agent may be talked into a write by a site's text.
it.effect(
  "an AI agent over MCP can't set which program Arroxy runs, the browser's sign-ins, nor a cookies file by a server's address: none is looked at, and it is told the command the person runs; it may set a cookies file of this computer and unset each, and the person's own clients set any",
  () =>
    Effect.gen(function* () {
      const looked: Array<string> = [];
      const { settings, setting, device } = yield* setupOn(
        "other",
        undefined,
        undefined,
        undefined,
        {
          statFile: (file) =>
            Effect.suspend(() => {
              looked.push(file);
              return Effect.succeed({ dir: false, file: true, size: 1, mtime: 1 } as never);
            }),
          ownToolCheck: (_tool, file) => Effect.sync(() => void looked.push(file)),
          // Arroxy's own FFmpeg couldn't be set up, and gallery-dl has no build here.
          toolChoices: (tool) =>
            Effect.succeed({ listed: tool !== "gallery-dl", failed: tool === "ffmpeg" }),
          toolStands: (tool, file) => Effect.succeed(file === `/found/${tool}`),
        },
      );
      const as = (client: string, key: string, value: unknown, dryRun = false) =>
        Effect.map(
          settings.write([{ ref: { _tag: "setting", key }, patch: { value } as never }], {
            dryRun,
            who: { device, client },
            at: 2_000_000,
          }),
          (w) => (w as Extract<Written, { _tag: "done" }>).results[0]!,
        );
      const shares = ["//nas/files/cookies.txt", "\\\\nas\\files\\cookies.txt"];
      for (const [key, value] of [
        ["tools.yt-dlp", "/opt/yt-dlp"],
        ["tools.ffmpeg", "\\\\nas\\files\\ffmpeg.exe"],
        ...shares.map((share) => ["cookies_file", share] as const),
        ["browser", "firefox"],
      ] as const)
        for (const dryRun of [true, false])
          expect(
            yield* as("mcp", key, key === "browser" ? { name: value } : value, dryRun),
          ).toMatchObject({
            outcome: "refused",
            skipped: [
              {
                code: key.startsWith("tools.") ? "person_sets_tool" : "this_device_only",
                path: ["patch", "value"],
                params: {
                  command: expect.stringMatching(`^arroxy setting set ${key} --value(-name)? `),
                },
              },
            ],
          });
      // What it may still do comes first, then the person's button, then the command.
      const refusal = (tool: string, file: string) =>
        Effect.map(as("mcp", `tools.${tool}`, file), (r) => r.skipped![0]!["message"]);
      const settingsOf = (tool: string) =>
        `Only the person can choose their own ${tool}: ask them to open Settings, Updates and tools in Arroxy, on the computer it runs on, and press`;
      expect(yield* refusal("ffmpeg", "/found/ffmpeg")).toBe(
        `First try “Set up FFmpeg again”. ${settingsOf("FFmpeg")} “Use your FFmpeg at /found/ffmpeg”, or to run arroxy setting set tools.ffmpeg --value /found/ffmpeg`,
      );
      // Nothing it could do helps a tool that works, or one with no build here.
      for (const tool of ["yt-dlp", "gallery-dl"])
        expect(yield* refusal(tool, "/other")).toBe(
          `${settingsOf(tool)} “Use a file of your own…”, or to run arroxy setting set tools.${tool} --value /other`,
        );
      expect(looked).toEqual([]);

      expect((yield* as("mcp", "cookies_file", "/srv/cookies.txt")).outcome).toBe("changed");
      expect((yield* as("cli", "cookies_file", shares[0]!)).outcome).toBe("changed");
      expect((yield* as("cli", "tools.yt-dlp", "/opt/yt-dlp")).outcome).toBe("changed");
      expect((yield* setting("tools.yt-dlp"))["spec"]).toEqual({ value: "/opt/yt-dlp" });
      expect(yield* refusal("yt-dlp", "/other")).toContain(
        `If the person's own yt-dlp is what fails, first try “Use Arroxy's own yt-dlp”. ${settingsOf("yt-dlp")}`,
      );
      expect((yield* as("mcp", "tools.yt-dlp", null)).outcome).toBe("changed");
      expect((yield* as("mcp", "cookies_file", null)).outcome).toBe("changed");
      expect((yield* as("cli", "browser", { name: "firefox" })).outcome).toBe("changed");
      expect((yield* as("mcp", "browser", null)).outcome).toBe("changed");
    }),
);

it.effect(
  "an AI agent over MCP switches to a copy of a tool the core found only on the core's own computer and with the person's yes, which any other file, or one no longer offered, doesn't take; without it nothing changes and its refusal says that a yes would do",
  () =>
    Effect.gen(function* () {
      const [found, other] = ["/opt/homebrew/bin/yt-dlp", "/Users/me/Downloads/yt-dlp"];
      let stands = true;
      const { settings, setting, device } = yield* setupOn(
        "other",
        undefined,
        undefined,
        undefined,
        {
          ownToolCheck: () => Effect.succeed(undefined),
          toolStands: (tool, file) =>
            Effect.sync(() => stands && tool === "yt-dlp" && file === found),
        },
      );
      const as = (patch: object, on = device, dryRun = false) =>
        Effect.map(
          settings.write(
            [{ ref: { _tag: "setting", key: "tools.yt-dlp" }, patch: patch as never }],
            { dryRun, who: { device: on, client: "mcp" }, at: 2_000_000 },
          ),
          (w) => (w as Extract<Written, { _tag: "done" }>).results[0]!,
        );
      const refusal = (r: Effect.Success<ReturnType<typeof as>>) => ({
        outcome: r.outcome,
        code: r.skipped?.[0]?.["code"],
        onYes: (r.skipped?.[0]?.["params"] as { readonly onYes?: boolean } | undefined)?.onYes,
      });
      const refused = { outcome: "refused", code: "person_sets_tool", onYes: undefined };
      for (const dryRun of [true, false])
        expect(refusal(yield* as({ value: found }, device, dryRun))).toEqual({
          ...refused,
          onYes: true,
        });
      expect(refusal(yield* as({ value: other, foundOk: true }))).toEqual(refused);
      expect(refusal(yield* as({ value: found, foundOk: true }, "a paired phone"))).toEqual(
        refused,
      );
      // It was changed or downloaded over between the form and the yes.
      stands = false;
      expect(refusal(yield* as({ value: found, foundOk: true }))).toEqual(refused);
      expect((yield* setting("tools.yt-dlp"))["spec"]).toEqual({});

      stands = true;
      expect((yield* as({ value: found, foundOk: true })).outcome).toBe("changed");
      expect((yield* setting("tools.yt-dlp"))["spec"]).toEqual({ value: found });
    }),
);

// Whoever runs a proxy sees where Arroxy goes, and going around the person's
// own shows sites their address (docs/adr/0011-every-request-on-the-users-route.md).
it.effect(
  "an AI agent over MCP changes how Arroxy connects, whichever way, only with the person's yes: without it nothing changes, and it is told what it would be, no password in it, and the command the person runs; the person's own clients need no yes",
  () =>
    Effect.gen(function* () {
      const { settings, setting, device } = yield* setup;
      const as = (client: string, patch: Record<string, unknown>, dryRun = false) =>
        Effect.map(
          settings.write([{ ref: { _tag: "setting", key: "route" }, patch }], {
            dryRun,
            who: { device, client },
            at: 2_000_000,
          }),
          (w) => (w as Extract<Written, { _tag: "done" }>).results[0]!,
        );
      const theirs = { _tag: "proxy", url: "http://127.0.0.1:8080" };
      const proxy = { _tag: "proxy", url: "http://me:p@ss@proxy.test:3128" };
      expect((yield* as("cli", { value: theirs })).outcome).toBe("changed");
      for (const [value, to, command] of [
        [
          proxy,
          { _tag: "proxy", url: "http://proxy.test:3128" },
          "set route --value-url ['\"]http://<user>:<password>@proxy.test:3128['\"]$",
        ],
        [
          { _tag: "proxy", url: "socks5://:p@ss@proxy.test" },
          { _tag: "proxy", url: "socks5h://proxy.test:1080" },
          "set route --value-url ['\"]socks5h://<user>:<password>@proxy.test:1080['\"]$",
        ],
        // Named as what it leads to, not in the look-alike letters it is typed in.
        [
          { _tag: "proxy", url: "http://pr\u043exy.test/" },
          { _tag: "proxy", url: "http://xn--prxy-65d.test:80" },
          "set route --value-url ['\"]?http://xn--prxy-65d.test:80['\"]?$",
        ],
        [{ _tag: "direct" }, { _tag: "direct" }, "set route --value direct$"],
        [{ _tag: "system" }, { _tag: "system" }, "set route --value system$"],
        [null, { _tag: "system" }, "unset route$"],
      ] as const)
        for (const dryRun of [true, false])
          expect(yield* as("mcp", { value }, dryRun)).toMatchObject({
            outcome: "refused",
            skipped: [
              {
                code: "route_unconfirmed",
                path: ["patch", "value"],
                params: {
                  to,
                  command: expect.stringMatching(`^arroxy setting ${command}`),
                },
              },
            ],
          });
      expect((yield* setting("route"))["spec"]).toEqual({ value: theirs });

      expect((yield* as("mcp", { value: theirs })).outcome).toBe("unchanged");
      expect((yield* as("mcp", { value: proxy, routeOk: true })).outcome).toBe("changed");
      expect((yield* as("renderer", { value: { _tag: "direct" } })).outcome).toBe("changed");
    }),
);

it.effect(
  "torrents: an agent changes their way out only with the person's yes, nobody else asks",
  () =>
    Effect.gen(function* () {
      const { one, setting, settings, device } = yield* setup;
      const vpn = { _tag: "one_connection", name: "Home VPN" };
      const as = (client: string, key: string, patch: object) =>
        Effect.map(
          settings.write([{ ref: { _tag: "setting", key }, patch: patch as never }], {
            dryRun: false,
            who: { device, client },
            at: 5_000_000,
          }),
          (w) => (w._tag === "done" ? w.results[0]! : undefined),
        );
      yield* as("renderer", "torrents.connection", { value: vpn });
      for (const [key, value] of [
        ["torrents.connection", { _tag: "any_connection" }],
        ["torrents.connection", null],
        ["torrents.proxy", "none"],
      ] as const)
        expect(yield* as("mcp", key, { value })).toMatchObject({
          outcome: "refused",
          skipped: [
            {
              code: "torrent_way_unconfirmed",
              params: { command: expect.stringContaining(`arroxy setting`) },
            },
          ],
        });
      expect((yield* setting("torrents.connection"))["spec"]).toEqual({ value: vpn });
      expect(yield* as("mcp", "torrents.proxy", { value: "none", routeOk: true })).toMatchObject({
        outcome: "changed",
      });
      // The program would pass over what it can't read, and block nothing.
      for (const [key, value] of [
        ["torrents.blocked", ["203.0.113.0/24", "203.0.113.9-203.0.113.1"]],
        ["torrents.blocked", ["::1:::"]],
        ["torrents.told_address", "1:::2"],
      ] as const)
        expect(
          yield* one([{ ref: { _tag: "setting", key }, patch: { value } as never }]),
          String(value),
        ).toMatchObject({ outcome: "refused", skipped: [{ code: "not_settable" }] });
      expect(
        yield* one([
          {
            ref: { _tag: "setting", key: "torrents.blocked" },
            patch: { value: ["203.0.113.0/24", "2001:db8::1", "203.0.113.1-203.0.113.9"] } as never,
          },
        ]),
      ).toMatchObject({ outcome: "changed" });
    }),
);

it.effect("torrents may be tied to a connection that is there as the setting is read", () =>
  Effect.gen(function* () {
    const address = (at: string, internal = false) => ({ address: at, internal }) as never;
    let now = connectionNames(() => ({
      lo0: [address("127.0.0.1", true), address("fe80::1")],
      utun0: [address("fe80::1234")],
      en5: [address("169.254.10.1")],
      en0: [address("fe80::1"), address("192.168.1.5")],
      utun4: [address("10.2.0.2")],
      bridge100: [address("192.168.7.1")],
      "vEthernet (WSL (Hyper-V firewall))": [address("172.20.0.1")],
      "vEthernet (Office)": [address("192.168.1.7")],
      "Ethernet, old": [address("192.168.1.6")],
    }));
    expect(now).toEqual(["en0", "utun4", "vEthernet (Office)", "Ethernet, old"]);
    const { setting } = yield* setupOn("other", undefined, undefined, undefined, {
      connections: () => now,
    });
    const offered = Effect.map(setting("torrents.connection"), (r) => r["values"]);
    // The program takes no name with a comma.
    expect(yield* offered).toEqual([
      { _tag: "any_connection" },
      { _tag: "one_connection", name: "en0" },
      { _tag: "one_connection", name: "utun4" },
      { _tag: "one_connection", name: "vEthernet (Office)" },
    ]);
    now = [];
    expect(yield* offered).toEqual([{ _tag: "any_connection" }]);
  }),
);

it.effect(
  "a route the person sets while a site is asked through a proxy they were offered stays, though the site answers",
  () =>
    Effect.gen(function* () {
      let meanwhile: Effect.Effect<unknown, unknown> = Effect.void;
      const { settings, setting, one, device } = yield* setupOn(
        "other",
        undefined,
        undefined,
        undefined,
        { routeAnswers: () => Effect.as(Effect.orDie(Effect.suspend(() => meanwhile)), true) },
      );
      const ref = { _tag: "setting", key: "route" };
      const value = { _tag: "proxy", url: "socks5://127.0.0.1:7890" };
      const press = [{ ref, patch: { value, ifAnswers: "https://example.com/a" } as never }];
      const who = { device, client: "renderer" };
      const pressed = Effect.gen(function* () {
        const proved = yield* settings.askRoutes(press, who);
        const w = yield* settings.write(press, { dryRun: false, who, at: 9_000_000, proved });
        return (w as Extract<Written, { _tag: "done" }>).results[0]!;
      });
      meanwhile = one([{ ref, patch: { value: { _tag: "direct" } } as never }]);
      expect(yield* pressed).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect((yield* setting("route"))["spec"]).toEqual({ value: { _tag: "direct" } });
      meanwhile = Effect.void;
      expect((yield* pressed).outcome).toBe("changed");
    }),
);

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
      skipped: [
        {
          code: "not_found",
          path: ["patch", "copyOf", "profile"],
          of: { _tag: "profile", key: "copy" },
          missing: { _tag: "profile", key: "nope" },
        },
      ],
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

it.effect(
  "places profiles before, after, first and last, and refuses a removed neighbour, offering it back in its own place",
  () =>
    Effect.gen(function* () {
      const { settings, profile, remove, run } = yield* setup;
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
        skipped: [
          {
            code: "profile_removed",
            params: { key: "b" },
            of: { _tag: "profile", key: "a" },
            removed: { _tag: "profile", key: "b" },
          },
        ],
        actions: [{ code: "restore_profile" }],
      });
      yield* remove("a");
      expect(yield* order()).toBe("c");
      yield* run((yield* profile("c", { place: { after: "a" } })).actions![0]);
      expect(yield* order()).toBe("a c");
    }),
);

it.effect(
  "remove hides a profile, moves the devices using it to 1080p video, switches off the lines that gave it to a site's links or to music, and Undo puts them all back, as it does a line removed while its profile is hidden",
  () =>
    Effect.gen(function* () {
      const { settings, device, profile, remove, setActive, run, record, site, one, siteRecord } =
        yield* setup;
      yield* profile("mine", { new: true, name: "Mine" });
      yield* profile("other", { new: true, name: "Other" });
      yield* setActive("mine");
      const music = { _tag: "setting", key: "music_profile" } as const;
      yield* one([{ ref: music, patch: { value: { profile: "mine", on: true } } }]);
      yield* site("instagram", "mine");
      yield* site("pinterest", "mine");
      yield* site("tiktok", "other");
      const remembered = () =>
        Effect.map(settings.linkLines(device), (l) => ({
          ...Object.fromEntries(l.sites),
          ...(l.music === undefined ? {} : { music: l.music }),
        }));
      expect(yield* settings.activeProfile(device)).toBe("mine");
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
          message: "1 device used this profile and now uses 1080p video",
        },
        {
          code: "profile_removed_sites",
          params: { count: 2, of: { _tag: "site", where: { ids: ["instagram", "pinterest"] } } },
        },
        { code: "profile_removed_lines", params: { count: 1, lines: ["music_profile"] } },
      ]);
      expect(yield* remembered()).toEqual({ tiktok: "other" });
      const asleep = { profile: "mine", off: true };
      expect((yield* siteRecord("instagram")).spec).toEqual(asleep);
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
      expect(undo.map((r) => r.outcome)).toEqual(Array(5).fill("changed"));
      expect(yield* settings.activeProfile(device)).toBe("mine");
      expect(yield* remembered()).toEqual({
        instagram: "mine",
        pinterest: "mine",
        music: "mine",
        tiktok: "other",
      });
      expect((yield* record("mine")).state).toBe("active");
      // Bug: Undo put the profile last; it goes back where it stood.
      expect(yield* settings.profileKeys({ builtIn: false })).toEqual(["mine", "other"]);

      yield* remove("mine");
      const forgot = yield* site("instagram", null);
      expect((yield* run(forgot.actions![0]))!.map((r) => r.outcome)).toEqual(["changed"]);
      expect((yield* siteRecord("instagram")).spec).toEqual(asleep);
    }),
);

it.effect(
  "a person who used Arroxy before the lines keeps their links' profiles and is offered the lines: Try it switches them on, its Undo offers them again, and No thanks ends the offer",
  () =>
    Effect.gen(function* () {
      const { settings, device, run, one } = yield* setup;
      const offer = Effect.map(settings.deviceRecord(device, device), (d) => {
        expect(Result.isSuccess(decodeStrict(AnyRecord, d))).toBe(true);
        expect(strayActions(d)).toEqual([]);
        return (
          d!.notices as ReadonlyArray<{ code: string; actions: ReadonlyArray<{ code: string }> }>
        ).find((n) => n.code === "link_profiles");
      });
      const on = Effect.map(settings.linkLines(device), (lines) =>
        Object.keys(lines)
          .filter((k) => k !== "sites" && k !== "yours")
          .toSorted(),
      );
      // Someone new has them from the start, and is offered nothing.
      expect(yield* on).toEqual(["music", "pictures", "podcasts", "sound"]);
      expect(yield* offer).toBeUndefined();

      yield* settings.offerLines;
      expect(yield* on).toEqual([]);
      const press = (code: string) =>
        Effect.flatMap(offer, (n) => run(n!.actions.find((a) => a.code === code)));
      const was = (yield* settings.settingRecord("music_profile")).spec;
      expect(yield* press("turn_on_link_profiles")).toMatchObject(
        Array(4).fill({ outcome: "changed" }),
      );
      expect(yield* on).toEqual(["music", "pictures", "podcasts", "sound"]);
      expect(yield* offer).toBeUndefined();
      yield* one(
        ["music_profile", "podcasts_profile", "pictures_profile", "sound_profile"].map((key) => ({
          ref: { _tag: "setting", key },
          patch: { value: null },
        })) as never,
      );
      expect((yield* settings.settingRecord("music_profile")).spec).toEqual(was);
      // Setting one line is an answer too, and leaves the others off.
      yield* one([
        {
          ref: { _tag: "setting", key: "music_profile" },
          patch: { value: { profile: "builtin.audio", on: true } },
        },
      ]);
      expect(yield* offer).toBeUndefined();
      expect(yield* on).toEqual(["music"]);
      yield* one([{ ref: { _tag: "setting", key: "music_profile" }, patch: { value: null } }]);
      yield* press("dismiss");
      expect(yield* offer).toBeUndefined();
      expect(yield* on).toEqual([]);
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
        {
          code: "profile_removed",
          path: ["patch", "profile"],
          removed: { _tag: "profile", key: "gone" },
        },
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
it.effect(
  "a device whose active profile was removed elsewhere shows it until dismissed or brought back",
  () =>
    Effect.gen(function* () {
      const { settings, device, profile, remove: removeBy, setActive, run } = yield* setup;
      const remove = (key: string) => removeBy(key, undefined, "mcp");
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
      skipped: [
        {
          code: "profile_removed",
          params: { key: "mine" },
          removed: { _tag: "profile", key: "mine" },
        },
      ],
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

it.effect(
  "Make this your default on a profile offers an Undo that gives the profile and your defaults back what each held, both or neither",
  () =>
    Effect.gen(function* () {
      const { settings, profile, one, record, run, write } = yield* setup;
      const defaults = Effect.map(settings.defaultsRecord(), (r) => r.spec.choices ?? {});
      const own = (key: string) => Effect.map(record(key), (r) => r.spec.choices ?? {});
      const move = (key: string) =>
        Effect.gen(function* () {
          // The last writes every row there is.
          return (yield* run(makeDefaults(yield* record(key)).at(-1)!))[0]!.actions!.find(
            (a) => a["code"] === "undo",
          )!;
        });
      const undone = (undo: Record<string, unknown>) => {
        const call = undo["call"] as { batch: ReadonlyArray<Item>; atomic?: boolean };
        return Effect.map(write(call.batch, { atomic: call.atomic === true }), (w) => w._tag);
      };
      yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 480 } } }]);
      yield* profile("mine", {
        new: true,
        name: "Mine",
        choices: { "quality.height": 720, "quality.codec": "av1" },
      });
      // A profile of the user's own, and a built-in, whose own values come back as its own.
      for (const [key, held] of [
        ["mine", { "quality.height": 720, "quality.codec": "av1" }],
        ["builtin.1080p", {}],
      ] as const) {
        const undo = yield* move(key);
        expect(yield* own(key)).not.toEqual(held);
        yield* run(undo);
        expect(yield* own(key)).toEqual(held);
        expect(yield* defaults).toEqual({ "quality.height": 480 });
      }
      // The profile changed since: neither goes back.
      const late = yield* move("mine");
      yield* one([
        { ref: { _tag: "profile", key: "mine" }, patch: { choices: { "quality.height": 360 } } },
      ]);
      expect(yield* undone(late)).toBe("stale");
      expect(yield* own("mine")).toEqual({ "quality.height": 360 });
      expect(yield* defaults).toMatchObject({ "quality.height": 720, "quality.codec": "av1" });
      // Your defaults changed since: neither goes back.
      const later = yield* move("mine");
      yield* one([{ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 240 } } }]);
      expect(yield* undone(later)).toBe("stale");
      expect(yield* own("mine")).toEqual({});
      expect(yield* defaults).toMatchObject({ "quality.height": 240 });
    }),
);

// As a profile brought over from old Arroxy holds it.
it.effect(
  "a language picked in a profile whose subtitles are switched off turns them on, and one that wants files alone keeps them out of the video",
  () =>
    Effect.gen(function* () {
      const { profile, record } = yield* setup;
      const files = { "extras.subtitles": true, "embed.subtitles": false };
      yield* profile("files", { new: true, name: "Files", choices: files });
      yield* profile("files", { choices: { "subtitles.languages": ["de"] } });
      expect((yield* record("files")).spec.choices).toEqual({
        ...files,
        "subtitles.languages": ["de"],
      });
      const off = { "extras.subtitles": false, "embed.subtitles": false };
      yield* profile("mine", { new: true, name: "Mine", choices: off });
      yield* profile("mine", { choices: { "subtitles.languages": ["de"] } });
      expect((yield* record("mine")).spec.choices).toEqual({ "subtitles.languages": ["de"] });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each<
  readonly [
    string,
    {
      mine: Record<string, unknown>;
      defaults?: Record<string, unknown>;
    },
    Record<string, unknown>,
  ]
>([
  [
    "Off beside the languages it holds over",
    { mine: { "subtitles.languages": ["de"], "extras.subtitles": false } },
    { "extras.subtitles": false },
  ],
  [
    "languages over subtitles your defaults have off",
    { mine: { "subtitles.languages": ["de"] }, defaults: { "extras.subtitles": false } },
    { "subtitles.languages": ["de"] },
  ],
])(
  "Make this your default leaves in a profile the subtitle choices without which its subtitles would turn on or off: %s",
  ([, { mine, defaults }, left]) =>
    Effect.gen(function* () {
      const { profile, one, record } = yield* setup;
      yield* profile("mine", { new: true, name: "Mine", choices: mine });
      if (defaults) yield* one([{ ref: { _tag: "defaults" }, patch: { choices: defaults } }]);
      const offers = makeDefaults(yield* record("mine"));
      const all = offers.find((a) => a.params?.["choice"] === undefined) ?? offers[0]!;
      yield* one((all.call as { batch: ReadonlyArray<Record<string, unknown>> }).batch as never);
      expect((yield* record("mine")).spec.choices ?? {}).toEqual(left);
    }),
);

const clash: ComputerProxy = { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] };
const viaClash = { _tag: "proxy", url: "http://127.0.0.1:7890", computer: true };

// ARCHITECTURE.md: a route per request, directly for a host the OS sends
// around the proxy.
it.effect(
  "while the route follows this computer, a link to loopback or to a host on its bypass list goes directly, and any other through its proxy; a proxy the user typed takes them all",
  () =>
    Effect.gen(function* () {
      const { settings, one } = yield* setupOn("other", undefined, undefined, {
        proxy: { ...clash, bypass: ["corp.example", ".lan"] },
      });
      const around = ["http://127.0.0.1:8080/feed", "https://corp.example/x", "http://nas.lan/x"];
      for (const link of around) expect(yield* settings.routeTo(link)).toEqual({ _tag: "direct" });
      expect(yield* settings.routeTo("https://github.com/x")).toEqual(viaClash);
      const typed = { _tag: "proxy", url: "http://10.0.0.2:3128" } as const;
      yield* one([{ ref: { _tag: "setting", key: "route" }, patch: { value: typed } }]);
      for (const link of around) expect(yield* settings.routeTo(link)).toEqual(typed);
    }),
);

it.effect(
  "titles come in the language Arroxy is shown in, by YouTube's code for it, until another is picked",
  () =>
    Effect.gen(function* () {
      const { settings, write } = yield* setup;
      const read = (asked: ReadonlyArray<string | undefined>) =>
        Effect.forEach(asked, (a) => settings.titleLanguage(a, "phone"));
      expect(
        yield* read(["uk", "pt-BR", "zh-Hant-HK", "zh-Hans", "es-MX", "en-US", undefined]),
      ).toEqual(["uk", "pt", "zh-TW", "zh-CN", "es", "en", "en"]);
      // Arroxy has no words in Greek: it is shown in the next language the
      // phone's system has, which its app says.
      expect(yield* read(["el"])).toEqual(["en"]);
      settings.appShows("phone", "de");
      expect(yield* read(["el", "uk"])).toEqual(["de", "uk"]);
      yield* write([{ ref: { _tag: "setting", key: "title_language" }, patch: { value: "el" } }]);
      expect(yield* read(["uk", undefined])).toEqual(["el", "el"]);
    }),
);

// A proxy address the core's own requests or the tools can't go out on
// would hold every download: saving it is refused, saying why and which
// forms work, while every form yt-dlp takes and Arroxy can use is kept as
// typed.
it.effect(
  "refuses saving a proxy address no request can go out on, saying why and the forms that work, and keeps one in any form yt-dlp takes as typed, its password's own #, / or @ included",
  () =>
    Effect.gen(function* () {
      const { settings, write } = yield* setup;
      const route = (url: string) =>
        write([
          { ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "proxy", url } } },
        ]);
      const plain = "socks5://CORP\\me:p#a/s?s@w+1%%40@10.0.0.2:1080";
      for (const [url, why, reason] of [
        ["socks4://10.0.0.1:1080", "socks4", "SOCKS4 isn't supported"],
        ["ftp://10.0.0.1:21", "kind", "not a kind of proxy Arroxy uses"],
        ["not a proxy", "unreadable", "not an address"],
        ["https://example.com/proxy.pac", "unreadable", "not an address"],
        ["127.0.0.1:99999", "unreadable", "not an address"],
        ["socks5://127.0.0.1:0", "unreadable", "not an address"],
        // Hosts no URL holds, which the core's HTTP client would throw on.
        ["192.168.1.300:8080", "unreadable", "not an address"],
        // A name longer than any can be.
        [`http://${"a".repeat(250)}.test:80`, "unreadable", "not an address"],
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
      expect(yield* settings.routeTo("https://example.com/")).toEqual({ _tag: "direct" });
      for (const url of [
        "127.0.0.1:8080",
        "localhost:3128",
        "me:p%40ss@10.0.0.2:3128",
        "https://proxy.example:8443/",
        "SOCKS5H://127.0.0.1:1080",
        "http://[::1]:3128",
        "socks://127.0.0.1:1080",
        plain,
      ]) {
        expect(yield* route(url)).toMatchObject({
          _tag: "done",
          results: [{ outcome: "changed" }],
        });
        expect(yield* settings.routeTo("https://example.com/")).toEqual({ _tag: "proxy", url });
      }
      expect(toolsRoute(yield* settings.routeTo("https://example.com/"))).toEqual({
        _tag: "proxy",
        url: "socks5h://CORP%5Cme:p%23a%2Fs%3Fs%40w%2B1%25%40@10.0.0.2:1080",
      });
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
      expect(yield* settings.routeTo("https://example.com/")).toEqual(viaClash);
      const from = hub.current();
      os.proxy = { _tag: "none" };
      clock = (clock + FRESH) as Micros;
      expect(yield* settings.routeTo("https://example.com/")).toEqual({ _tag: "direct" });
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
  "refuses a setting not built, and says so in its record, whose Unset clears a value a newer Arroxy left on it",
  () =>
    Effect.gen(function* () {
      const { one, setting, run, sql } = yield* setupOn("other", undefined, undefined, undefined, {
        off: () => partsOff(["torrents"]),
      });
      expect(
        yield* one([{ ref: { _tag: "setting", key: "incoming_port" }, patch: { value: 6881 } }]),
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "not_built" }] });
      const port = yield* setting("incoming_port");
      expect(port).toMatchObject({ notBuilt: true, spec: {} });
      expect(port).not.toHaveProperty("shipped");
      // How many torrents seed: no torrent is downloaded yet, so it has no meaning unset either.
      const seeds = yield* setting("slots.upload");
      expect(seeds).toMatchObject({ notBuilt: true, spec: {} });
      expect(seeds).not.toHaveProperty("unset");
      for (const key of ["route", "slots.probe", "load_limit", "start_at_login"] as const)
        expect(yield* setting(key), key).not.toHaveProperty("notBuilt");
      // Go easy on sites is gone, and a script that still sets it hears so.
      expect(
        yield* one([{ ref: { _tag: "setting", key: "gentle" }, patch: { value: "careful" } }]),
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "gentle_gone" }] });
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

it.effect(
  "the download bar keeps Audio only beside a video profile until the person picks their own up to three, each device's apart, and a hidden one is back in its place once shown again",
  () =>
    Effect.gen(function* () {
      const { settings, device, one, profile, remove, setActive, sql } = yield* setup;
      yield* sql`INSERT INTO settings_devices (id, name, active_profile) VALUES ('d_phone', 'Phone', 'builtin.1080p')`;
      const pick = (keys: ReadonlyArray<string> | null, id = device) =>
        one([{ ref: { _tag: "device", id }, patch: { quickProfiles: keys } as never }]);
      const quick = (id = device) =>
        Effect.map(settings.deviceRecord(id, device), (r) => {
          expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
          const at = (k: "spec" | "shipped") =>
            (r![k] as { readonly quickProfiles?: ReadonlyArray<string> }).quickProfiles;
          return at("spec") ?? at("shipped");
        });
      expect(yield* quick()).toEqual(["builtin.audio"]);
      yield* setActive("builtin.audio");
      expect(yield* quick()).toEqual(["builtin.1080p"]);
      yield* setActive("builtin.1080p");

      yield* profile("mine", { new: true, name: "Mine" });
      expect(yield* pick(["builtin.2160p", "mine", "builtin.audio"])).toMatchObject({
        outcome: "changed",
        changed: [["quickProfiles"]],
      });
      expect(yield* quick()).toEqual(["builtin.2160p", "mine", "builtin.audio"]);

      expect(yield* quick("d_phone")).toEqual(["builtin.audio"]);

      yield* remove("mine");
      expect(yield* quick()).toEqual(["builtin.2160p", "builtin.audio"]);
      expect(yield* pick(["mine"])).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "profile_removed", params: { key: "mine" } }],
      });
      yield* profile("mine", { restore: true });
      expect(yield* quick()).toEqual(["builtin.2160p", "mine", "builtin.audio"]);
      // One unpinned meanwhile takes no removed one with it, which the client can't see.
      yield* remove("mine");
      yield* pick(["builtin.audio"]);
      yield* profile("mine", { restore: true });
      expect(yield* quick()).toEqual(["builtin.audio", "mine"]);

      yield* pick([]);
      expect(yield* quick()).toEqual([]);
      yield* pick(null);
      expect(yield* quick()).toEqual(["builtin.audio"]);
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
        patch: {
          locale: "uk-UA",
          theme: "dark",
          lightTheme: "sand",
          darkTheme: "ocean",
          contrast: "stronger",
          downloadsSide: "left",
          downloadsPosition: "over",
          sidebarOrder: ["explore", "downloads"],
          sidebarHidden: ["agents", "community"],
          accent: 293,
          font: "Georgia",
          textSize: 16,
          clipboardWatch: false,
        },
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
      spec: {
        locale: "pl-PL",
        theme: "dark",
        lightTheme: "sand",
        darkTheme: "ocean",
        contrast: "stronger",
        downloadsSide: "left",
        downloadsPosition: "over",
        sidebarOrder: ["explore", "downloads"],
        sidebarHidden: ["agents", "community"],
        accent: 293,
        font: "Georgia",
        textSize: 16,
        clipboardWatch: false,
        language: "en-GB",
      },
      thisSession: false,
    });
    expect(rec).not.toHaveProperty("activeProfileStamp");
    expect(Result.isSuccess(decodeStrict(AnyRecord, rec))).toBe(true);
    // An entry only a newer Arroxy has, left by it in the same database, is skipped: sent, it
    // would have the whole record refused, every other preference with it.
    yield* sql`
      UPDATE settings_devices SET sidebar_order = '["smell","explore"]', sidebar_hidden = '["smell"]'
      WHERE id = ${device}`;
    const newer = yield* settings.deviceRecord(device, "other");
    expect(newer).toMatchObject({ spec: { theme: "dark", sidebarOrder: ["explore"] } });
    expect(newer).not.toHaveProperty("spec.sidebarHidden");
    expect(Result.isSuccess(decodeStrict(AnyRecord, newer))).toBe(true);
  }),
);

it.effect("the sidebar says nothing of torrents while they are off, and keeps their place", () =>
  Effect.gen(function* () {
    const { settings, sql } = yield* setupOn("other", undefined, undefined, undefined, {
      off: () => partsOff(["torrents"]),
    });
    const device = yield* settings.thisDevice;
    const record = settings.deviceRecord(device, device);
    const shipped = yield* record;
    expect(JSON.stringify(shipped)).not.toContain("torrents");
    expect(shipped).toMatchObject({ shipped: { sidebarOrder: expect.arrayContaining(["sites"]) } });
    yield* sql`
      UPDATE settings_devices SET sidebar_order = '["torrents","explore"]', sidebar_hidden = '["torrents"]'
      WHERE id = ${device}`;
    const kept = yield* record;
    expect(kept).toMatchObject({ spec: { sidebarOrder: ["explore"] } });
    expect(kept).not.toHaveProperty("spec.sidebarHidden");
    // What a client writes, who isn't told of them, leaves them where they stood.
    yield* settings.write(
      [
        {
          ref: { _tag: "device", id: device },
          patch: { sidebarOrder: ["sites", "explore"], sidebarHidden: ["agents"] } as never,
        },
      ],
      { dryRun: false, who: { device, client: "renderer" }, at: 2_000_000 },
    );
    const [row] = yield* sql`SELECT sidebar_order, sidebar_hidden FROM settings_devices`;
    expect(row).toEqual({
      sidebar_order: '["torrents","sites","explore"]',
      sidebar_hidden: '["torrents","agents"]',
    });
    expect(allowedOn(["downloads", "torrents"], partsOff(["torrents"]))).toEqual(["downloads"]);
    const patch = (sidebarOrder: ReadonlyArray<string>) => [
      { ref: { _tag: "device", id: device }, patch: { sidebarOrder } },
    ];
    expect(offIn(patch(["explore", "torrents"]), partsOff(["torrents"]))).toEqual([
      0,
      "patch",
      "sidebarOrder",
      1,
    ]);
    expect(offIn(patch(["explore"]), partsOff(["torrents"]))).toBeUndefined();
  }),
);

// Settings on a real database whose build has words for `languages` and
// whose core keeps the votes in `asked`, sent where `voting` is true.
const languageSetup = (
  languages: ReadonlyArray<string>,
  o: { readonly voting?: boolean; readonly asked?: Array<string> } = {},
) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-settings-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const asked = o.asked ?? [];
    const hub = yield* makeHub;
    // A feedback address that keeps the votes in `asked`.
    const feedback = {
      voted: () => Effect.sync(() => ({ features: [], languages: [...asked] })),
      keepVote: (v: { readonly id: string }) => Effect.sync(() => void asked.push(v.id)),
    } as unknown as Feedback;
    const settings: ReturnType<typeof makeSettings> = makeSettings(db.sql, hub, {
      votes: makeVotes({
        feedback: () => (o.voting === false ? undefined : feedback),
        hub,
        languages,
        devicesChanged: Effect.suspend(() => settings.votesChanged),
      }),
    });
    const device = yield* settings.thisDevice;
    const set = (patch: object) =>
      settings.write([{ ref: { _tag: "device", id: device }, patch: patch as never }], {
        dryRun: false,
        who: { device, client: "renderer" },
        at: 1_000_000,
      });
    const record = Effect.map(settings.deviceRecord(device, device), (r) => {
      expect(Result.isSuccess(decodeStrict(AnyRecord, r))).toBe(true);
      return r as unknown as {
        lacking?: string;
        actions: ReadonlyArray<Obj>;
        notices: ReadonlyArray<Obj>;
      };
    });
    return { settings, device, set, record, asked, hub, feedback, sql: db.sql };
  });

// The core says which language a device's person asked for and Arroxy has
// no words for, by the same rule every client shows a language by, so no
// client decides it; the record offers asking for it until a vote went.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { name: "a Language with no words", language: "hu", locale: "de-DE", lacking: "hu" },
  { name: "a Language by its region", language: "hu-HU", locale: undefined, lacking: "hu" },
  { name: "the system's, following it", language: undefined, locale: "vi-VN", lacking: "vi" },
  { name: "another script", language: undefined, locale: "zh-TW", lacking: "zh-Hant" },
  { name: "a Language with words over the system's", language: "de", locale: "hu-HU" },
  { name: "the system's with words", language: undefined, locale: "pt-PT" },
  { name: "nothing named", language: undefined, locale: undefined },
  { name: "a C locale", language: undefined, locale: "C.UTF-8" },
  { name: "a Language that names no language", language: "und", locale: undefined },
  {
    name: "a Language that is no language's name, following the system",
    language: "polish",
    locale: "hu-HU",
    lacking: "hu",
  },
])(
  "a device's record names the language its person asked for that has no words, and offers to ask for it: $name",
  ({ language, locale, lacking }) =>
    Effect.gen(function* () {
      const { set, record } = yield* languageSetup(["en", "de", "pt-BR", "zh-Hans"]);
      yield* set({ language: language ?? null, locale: locale ?? null });
      const r = yield* record;
      expect(r.lacking).toBe(lacking);
      const ask = r.actions.filter((a) => a["code"] === "ask_for_language");
      expect(ask).toEqual(
        lacking === undefined
          ? []
          : [
              expect.objectContaining({
                params: { language: lacking },
                call: {
                  _tag: "edit",
                  batch: [{ ref: { _tag: "vote" }, patch: { kind: "language", code: lacking } }],
                },
              }),
            ],
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "a device's record offers no ask for its language once a vote for it went, or where the core takes no votes, and stops naming it once a build ships it",
  () =>
    Effect.gen(function* () {
      const a = yield* languageSetup(["en"], { asked: ["hu"] });
      yield* a.set({ language: "hu" });
      expect(yield* a.record).toMatchObject({ lacking: "hu" });
      expect((yield* a.record).actions.map((x) => x["code"])).not.toContain("ask_for_language");
      const none = yield* languageSetup(["en"], { voting: false });
      yield* none.set({ language: "hu" });
      expect(yield* none.record).toMatchObject({ lacking: "hu" });
      expect((yield* none.record).actions.map((x) => x["code"])).not.toContain("ask_for_language");
      const shipped = yield* languageSetup(["en", "pl", "zh-Hant"]);
      for (const locale of ["pl-PL", "zh-TW"]) {
        yield* shipped.set({ locale });
        expect(yield* shipped.record).not.toHaveProperty("lacking");
      }
    }).pipe(Effect.scoped),
);

// A vote for a language changes what every device's record offers, so its
// going reaches every client's records as well as the vote record.
it.effect("a language vote that went republishes the vote record and every device's record", () =>
  Effect.gen(function* () {
    const { settings, device, hub, sql, feedback } = yield* languageSetup(["en"]);
    yield* sql`INSERT INTO settings_devices (id, name, active_profile) VALUES ('d_phone', 'Phone', 'builtin.1080p')`;
    const votes = makeVotes({
      feedback: () => feedback,
      hub,
      languages: ["en"],
      devicesChanged: settings.votesChanged,
    });
    const plan = yield* votes.plan<string>({ kind: "language", code: "hu-HU" });
    if (plan._tag !== "send") throw new Error(plan._tag);
    const from = hub.current();
    yield* plan.send(Effect.succeed({ report: "sent", went: true }), "on its way");
    const got = yield* Stream.runCollect(
      Stream.take((yield* hub.since(from))!, hub.current() - from),
    );
    expect(
      [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag)).toSorted(),
    ).toEqual([`device:${device}`, "device:d_phone", "vote:"].toSorted());
  }).pipe(Effect.scoped),
);

// First start says it once: a line while the device's first start is open,
// which its Dismiss or a vote for the language ends for good.
it.effect(
  "while a device's first start is open, a language it lacks has a notice with Ask and Dismiss, which a dismiss or a vote ends for good",
  () =>
    Effect.gen(function* () {
      const { settings, device, set, record, asked, sql } = yield* languageSetup(["en"]);
      const lacking = Effect.map(record, (r) =>
        r.notices.filter((n) => n["code"] === "language_offer"),
      );
      yield* settings.localeReported(device, "hu-HU");
      // Not before first start opens.
      expect(yield* lacking).toEqual([]);
      yield* settings.windowOpened(device, 1_000_000 as Micros);
      const [line] = yield* lacking;
      expect(line).toMatchObject({ params: { language: "hu" } });
      expect((line!["actions"] as ReadonlyArray<Obj>).map((a) => a["code"])).toEqual([
        "ask_for_language",
        "dismiss",
      ]);
      // A vote for it ends it.
      asked.push("hu");
      expect(yield* lacking).toEqual([]);
      asked.pop();
      // Its Dismiss ends it for good, even past a restart of first start.
      const dismiss = (line!["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "dismiss");
      const call = dismiss!["call"] as { batch: ReadonlyArray<Item> };
      yield* settings.write(call.batch, {
        dryRun: false,
        who: { device, client: "renderer" },
        at: 2_000_000,
      });
      expect(yield* lacking).toEqual([]);
      expect(yield* record).toMatchObject({ lacking: "hu" });
      // The welcome itself stays open.
      expect((yield* record).notices.map((n) => n["code"])).toContain("welcome");
      yield* set({ dismiss: ["welcome"] });
      yield* sql`UPDATE settings_devices SET welcome = NULL, welcome_at = NULL`;
      yield* settings.windowOpened(device, 3_000_000 as Micros);
      expect(yield* lacking).toEqual([]);
    }).pipe(Effect.scoped),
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

it.effect(
  "sets a device's profile, refusing one that doesn't exist; a new device starts on 1080p video",
  () =>
    Effect.gen(function* () {
      const { settings, device, setActive } = yield* setup;
      expect(yield* setActive("nope")).toMatchObject({
        skipped: [
          {
            code: "not_found",
            of: { _tag: "device", id: device },
            missing: { _tag: "profile", key: "nope" },
          },
        ],
      });
      expect(yield* settings.activeProfile(device)).toBe("builtin.1080p");
      expect((yield* setActive("builtin.1080p")).outcome).toBe("unchanged");
      expect((yield* setActive("builtin.720p")).outcome).toBe("changed");
      expect(yield* settings.activeProfile(device)).toBe("builtin.720p");
      expect(yield* settings.deviceIds({ profile: ["builtin.720p"] })).toEqual([device]);
      expect(yield* settings.deviceIds({ profile: ["builtin.1080p"] })).toEqual([]);
    }),
);

it.effect(
  "your defaults' record, and each library type's, names the rows the device's profile sets too, yours those of another profile once it is active",
  () =>
    Effect.gen(function* () {
      const { settings, device, one, profile, setActive } = yield* setup;
      yield* one([
        {
          ref: { _tag: "defaults" },
          patch: { choices: { "quality.height": 480, "quality.frameRate": 30 } },
        },
        {
          ref: { _tag: "defaults", libraryType: "general" },
          patch: { choices: { "quality.height": 720, "names.item": "{title}" } },
        },
      ]);
      // 1080p video sets the height only, over General's too: a profile sits
      // above a library type's defaults.
      expect((yield* settings.defaultsRecord(undefined, device)).overridden).toEqual([
        { choice: "quality.height", profile: "builtin.1080p", value: 1080 },
      ]);
      expect((yield* settings.defaultsRecord("general", device)).overridden).toEqual([
        { choice: "quality.height", profile: "builtin.1080p", value: 1080 },
      ]);
      // A call with no device names none.
      expect((yield* settings.defaultsRecord()).overridden).toBeUndefined();
      expect((yield* settings.defaultsRecord("general")).overridden).toBeUndefined();
      yield* profile("mine", { new: true, name: "Mine", choices: { "quality.frameRate": 60 } });
      yield* setActive("mine");
      expect((yield* settings.defaultsRecord(undefined, device)).overridden).toEqual([
        { choice: "quality.frameRate", profile: "mine", value: 60 },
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

// ---- Profile groups (settings.ts, "Profile groups").

const video = "builtin.video";
const yours = "builtin.yours";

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
    }),
);
