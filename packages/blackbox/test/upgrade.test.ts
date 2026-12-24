// The first start after old Arroxy, across the process boundary and a
// restart: a real daemon creates its database beside old Arroxy's folder
// and asks before anything comes over, the question outlives a restart, a
// client's answer brings what it ticks once, What's new then tells it until
// a client dismisses it, diagnostics keeps the report's codes, and old
// Arroxy's folder is as it was (CONTRIBUTING.md, non-negotiable 5).  What
// each setting becomes, and every rule of the answer, is tested in process
// (packages/core/test/old-arroxy.test.ts).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Effect, Result, Stream } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { oldStore } from "../../os/test/oldStore.ts";
import { runtime, runtimeEnvironment, startDaemon, tempFolder } from "./daemon.ts";

const cli = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
// Hand-written, modeled on old Arroxy 0.7.4's settings.json, with its
// sign-in source set to a browser (packages/core/test/old-arroxy/README.md).
const settings = fileURLToPath(
  new URL("../../core/test/old-arroxy/settings-0.7.4-changed.json", import.meta.url),
);

const arroxy = (dataFolder: string, ...args: ReadonlyArray<string>) =>
  new Promise<{ readonly code: number | null; readonly stdout: string }>((resolve) => {
    const child = spawn(runtime, [cli, ...args], {
      env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: dataFolder, ...runtimeEnvironment },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout.on("data", (b: Buffer) => (stdout += b.toString("utf8")));
    child.on("close", (code) => resolve({ code, stdout }));
  });
// A record the CLI prints with `--json`.
const record = async (dataFolder: string, ...args: ReadonlyArray<string>) => {
  const r = await arroxy(dataFolder, "--json", ...args);
  expect(r.code).toBe(0);
  return JSON.parse(r.stdout.trim().split("\n")[0]!).value as Record<string, any>;
};
const updated = (queue: Record<string, any>) =>
  (queue["notices"] as ReadonlyArray<Record<string, any>>).find(
    (n) => n["code"] === "updated" || n["code"] === "updated_asks",
  );

// Every entry under `dir`: its name, kind, mode, size, modification time
// and contents, so any write, touch or chmod shows.
const tree = (dir: string): ReadonlyArray<string> =>
  fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .toSorted()
    .map((name) => {
      const at = path.join(dir, name);
      const s = fs.lstatSync(at, { bigint: true });
      const contents = s.isFile()
        ? createHash("sha256").update(fs.readFileSync(at)).digest("hex")
        : "";
      return `${name} ${s.mode} ${s.size} ${s.mtimeNs} ${contents}`;
    });

// Old Arroxy's folder where Electron kept it for an app named `arroxy`,
// under the daemon's home, and the data folder a first start imports it into.
const oldArroxy = () => {
  const home = tempFolder("home");
  const old = path.join(
    home,
    ...(process.platform === "win32"
      ? ["AppData", "Roaming"]
      : process.platform === "darwin"
        ? ["Library", "Application Support"]
        : [".config"]),
    "arroxy",
  );
  fs.mkdirSync(old, { recursive: true });
  const file = JSON.parse(fs.readFileSync(settings, "utf8"));
  file.common.cookiesMode = "browser";
  // The user's own tools would read this computer's files.
  delete file.common.binaryOverrides;
  fs.writeFileSync(path.join(old, "settings.json"), JSON.stringify(file));
  fs.mkdirSync(path.join(old, "Partitions"));
  fs.writeFileSync(path.join(old, "Partitions", "Cookies"), "Explore's own");
  return { home, old, before: tree(old), data: tempFolder("data") };
};

// A call over the contract, as a client's.
const call = (data: string, method: string, payload: unknown) =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, "renderer"), (c) => c.call(method, payload))),
  ) as Promise<Record<string, any>>;
// The answer that ticks everything the question lists now.
const everything = async (data: string) => {
  const question = await call(data, "get", { ref: { _tag: "import" } });
  return call(data, "edit", {
    batch: [
      {
        ref: { _tag: "import" },
        patch: {
          groups: question["groups"].map((g: Record<string, unknown>) => g["group"]),
          profiles: question["profiles"].map((p: Record<string, unknown>) => p["id"]),
        },
      },
    ],
  });
};
const codes = (notice: Record<string, any> | undefined) =>
  ((notice?.["actions"] ?? []) as ReadonlyArray<Record<string, unknown>>).map((a) => a["code"]);

it("a first start after old Arroxy asks before anything comes over, a restart still asks, and old Arroxy's folder stays as it was", async () => {
  const { home, old, before, data } = oldArroxy();
  const first = startDaemon(data, ["--old-arroxy"], { home });
  await first.next("ready");
  const asked = updated(await call(data, "get", { ref: { _tag: "queue" } }));
  expect(asked?.["params"]?.["imported"]).toBeUndefined();
  expect(codes(asked)).toEqual([
    "release_notes",
    "preview_import",
    "bring_over_everything",
    "start_fresh",
  ]);
  // The way back to old Arroxy names old Arroxy's folder and this core's own.
  const back = await call(data, "get", { ref: { _tag: "rollback" } });
  expect(back["steps"].slice(0, 2)).toEqual([
    expect.objectContaining({ code: "kept", params: { folder: old } }),
    expect.objectContaining({ code: "own_data", params: { folder: data } }),
  ]);
  expect(
    (await call(data, "get", { ref: { _tag: "setting", key: "speed_limit" } }))["spec"]?.["value"],
  ).toBeUndefined();
  await Effect.runPromise(stop(data, "cli"));
  expect(await first.exited).toBe(0);
  expect(tree(old)).toEqual(before);

  const second = startDaemon(data, ["--old-arroxy"], { home });
  await second.next("ready");
  expect(codes(updated(await call(data, "get", { ref: { _tag: "queue" } })))).toEqual([
    "release_notes",
    "preview_import",
    "bring_over_everything",
    "start_fresh",
  ]);
  await Effect.runPromise(stop(data, "cli"));
  expect(await second.exited).toBe(0);
  expect(tree(old)).toEqual(before);
});

it("an answer brings what it ticks once, What's new tells it until dismissed, and diagnostics keeps the report's codes", async () => {
  const { home, old, before, data } = oldArroxy();
  const daemon = startDaemon(data, ["--old-arroxy"], { home });
  await daemon.next("ready");
  const question = await call(data, "get", { ref: { _tag: "import" } });
  const answer = {
    batch: [
      {
        ref: { _tag: "import" },
        patch: {
          groups: question["groups"].map((g: Record<string, unknown>) => g["group"]),
          profiles: question["profiles"].map((p: Record<string, unknown>) => p["id"]),
        },
      },
    ],
  };
  expect((await call(data, "edit", answer))["results"][0]["outcome"]).toBe("changed");
  const again = await call(data, "edit", answer);
  expect(again["results"][0]).toMatchObject({
    outcome: "refused",
    skipped: [{ code: "import_answered" }],
  });
  expect((await call(data, "get", { ref: { _tag: "import" } }))["_tag"]).toBe("absent");
  const told = updated(await record(data, "queue", "show"));
  expect(told?.["params"]?.["imported"]).toMatchObject({
    came: { profiles: 6, signInSource: true },
    left: [
      { code: "own_pace" },
      { code: "browser_sites" },
      { code: "profile_subfolder", profile: "Lectures" },
    ],
  });
  expect(codes(told)).toEqual(["release_notes", "choose_sites", "dismiss"]);
  expect((await arroxy(data, "queue", "dismiss")).code).toBe(0);
  expect(updated(await record(data, "queue", "show"))).toBeUndefined();
  expect((await record(data, "diagnostics", "show"))["imported"]).toMatchObject({
    profiles: 6,
    signInSource: true,
    left: ["own_pace", "browser_sites", "profile_subfolder"],
  });
  await Effect.runPromise(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
  expect(tree(old)).toEqual(before);
});

it("sign-ins made in old Arroxy's Explore are named before the yes, wait through a restart for the app's copy, and each site then says whether its own still works", async () => {
  const { home, old, data } = oldArroxy();
  const site = await fixture.start([]);
  const session = site.signIn("alice");
  const later = Math.floor(Date.now() / 1000) + 86_400;
  oldStore(old, [
    { host: "fixture.test", name: session.name, value: session.value, expires: later },
    { host: ".instagram.com", name: "sessionid", value: "invented", expires: 1_000 },
  ]);
  const before = tree(old);
  const signIns = async () =>
    (await call(data, "get", { ref: { _tag: "import" } }))["groups"].find(
      (g: Record<string, unknown>) => g["group"] === "explore_sign_ins",
    )?.["signIns"];
  const edit = async (ref: object, patch: object) =>
    (await call(data, "edit", { batch: [{ ref, patch }] }))["results"][0]["outcome"];
  try {
    let daemon = startDaemon(data, ["--old-arroxy"], { home });
    await daemon.next("ready");
    await edit({ _tag: "setting", key: "route" }, { value: { _tag: "proxy", url: site.proxy } });
    expect(await signIns()).toMatchObject({
      state: "offered",
      sites: expect.arrayContaining([
        { site: "fixture", state: "brings" },
        { site: "instagram", state: "ended" },
      ]),
    });
    expect(await edit({ _tag: "import" }, { groups: ["explore_sign_ins"] })).toBe("changed");
    await Effect.runPromise(stop(data, "cli"));
    await daemon.exited;
    daemon = startDaemon(data, ["--old-arroxy"], { home });
    await daemon.next("ready");
    expect(await signIns()).toMatchObject({ state: "waiting", from: old, keep: [] });
    // The app's part: Explore's jar, with the cookies it took, then its word.
    await edit(
      { _tag: "signin", where: {} },
      { push: { source: "explore", cookies: [session], userAgent: "Explore" } },
    );
    expect(await edit({ _tag: "import" }, { signIns: { copied: true } })).toBe("changed");
    const done = await signIns();
    expect(done["state"]).toBe("done");
    expect(done["sites"]).toEqual(
      expect.arrayContaining([
        { site: "fixture", state: "came" },
        // Its account is another site's, so this one asks to sign in.
        { site: "fixture-b", state: "again" },
        { site: "instagram", state: "again" },
      ]),
    );
    expect(tree(old)).toEqual(before);
    await Effect.runPromise(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);
  } finally {
    await site.close();
  }
});

// What's new's notes are the core's, so a terminal reads what a window shows,
// and the running version's stay once What's new is dismissed.
it("a core lists the running version's release notes to every client, over the wire and in the terminal, and keeps them after What's new is dismissed", async () => {
  const { home, data } = oldArroxy();
  // The running version of a core run from source.
  const notes = [
    {
      version: "0.0.0-next",
      intro: [],
      sections: [{ kind: "fix", entries: [{ text: "A stalled download fails." }] }],
    },
    { version: "9.9.9", intro: [], sections: [{ kind: "note", entries: [{ text: "Later." }] }] },
  ];
  const daemon = startDaemon(data, ["--old-arroxy", "--notes", JSON.stringify(notes)], { home });
  await daemon.next("ready");
  const listed = async () => {
    const r = await call(data, "get", { ref: { _tag: "notes" } });
    return r["releases"] as ReadonlyArray<Record<string, any>>;
  };
  // Only the running version's, with a person's import question open, and
  // never a version later than it.
  expect((await listed()).map((r) => r["version"])).toEqual(["0.0.0-next"]);
  const shown = await arroxy(data, "notes", "show");
  expect(shown.code).toBe(0);
  expect(shown.stdout).toContain("    - A stalled download fails.");
  // A word that is no language the build has notes in is said, with the language answered.
  const stranger = await arroxy(data, "notes", "show", "xx");
  expect(stranger.stdout).toContain(
    "Arroxy has no notes in Language \u201cxx\u201d, so they're shown in English.",
  );
  expect((await call(data, "get", { ref: { _tag: "notes", language: "xx" } }))["language"]).toBe(
    "en",
  );
  await call(data, "edit", {
    batch: [{ ref: { _tag: "import" }, patch: { groups: [], profiles: [] } }],
  });
  expect((await arroxy(data, "queue", "dismiss")).code).toBe(0);
  expect(updated(await record(data, "queue", "show"))).toBeUndefined();
  expect((await listed()).map((r) => r["version"])).toEqual(["0.0.0-next"]);
  await Effect.runPromise(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
});

// A window follows its device's record; what an answer brings over reaches
// it as soon as the answer has landed, not at the next start.
it("a client following its device sees the preferences an answer brings over", async () => {
  const { home, data } = oldArroxy();
  const daemon = startDaemon(data, ["--old-arroxy"], { home });
  await daemon.next("ready");
  const dark = Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "renderer"), (c) =>
        c.watch({ of: { _tag: "device", where: {} } }).pipe(
          Stream.filter((e) => (e as Record<string, any>)["_tag"] === "record"),
          Stream.map((e) => (e as Record<string, any>)["record"] as Record<string, any>),
          Stream.filter((r) => r["spec"]?.["theme"] === "dark"),
          Stream.runHead,
        ),
      ),
    ),
  );
  // The fixture's old Arroxy had the dark theme.
  await call(data, "edit", {
    batch: [{ ref: { _tag: "import" }, patch: { groups: ["preferences"], profiles: [] } }],
  });
  expect((await dark)._tag).toBe("Some");
  await Effect.runPromise(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
});

// Old downloads, end to end: what each row of the old list becomes is
// tested in process (packages/core/test/old-downloads.test.ts).
it("a person's old downloads come over: finished ones in Downloads with their date, picture and file, or said to be missing, the rest paused until resumed; a link had there ends as a duplicate, and a restart brings nothing twice", async () => {
  const { home, old, data } = oldArroxy();
  const cover = { id: "cover", ext: "jpg", type: "image/jpeg", width: 480, height: 270 };
  const bytes = fixture.contentOf("cover", 2048);
  const site = await fixture.start([
    { ...fixture.video("kept"), thumbnails: [{ ...cover, bytes }] },
    fixture.item("waiting"),
  ]);
  try {
    const folder = tempFolder("old-downloads");
    const kept = path.join(folder, "Kept.mp4");
    fs.writeFileSync(kept, "an old file");
    // Hand-written, in the shape old Arroxy 0.7.4 saved its queue.json.
    const row = (id: string, status: string, more: object = {}) => ({
      id: `old-${id}`,
      url: fixture.link(id),
      title: `Old ${id}`,
      outputDir: folder,
      status,
      error: null,
      addedAt: "2026-10-20T10:00:00.000Z",
      finishedAt: status === "done" ? "2026-10-20T10:03:00.000Z" : null,
      artifacts: [],
      job: { kind: "single-format", extractor: "generic", extractorKey: "Generic" },
      ...more,
    });
    const media = (file: string) => ({ artifacts: [{ kind: "media", path: file, sizeBytes: 11 }] });
    fs.writeFileSync(
      path.join(old, "queue.json"),
      JSON.stringify({
        items: [
          row("kept", "done", {
            ...media(kept),
            thumbnail: `${fixture.link("kept")}/thumbnail/cover`,
          }),
          row("gone", "done", media(path.join(folder, "Gone.mp4"))),
          row("waiting", "pending"),
          row("broke", "error", { error: { kind: "network", raw: "The connection dropped" } }),
          { id: "damaged" },
        ],
      }),
    );
    const before = tree(old);
    const daemon = startDaemon(data, ["--old-arroxy"], { home });
    await daemon.next("ready");
    await call(data, "edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
    const question = await call(data, "get", { ref: { _tag: "import" } });
    expect(
      question["groups"].find((g: Record<string, unknown>) => g["group"] === "old_downloads"),
    ).toMatchObject({
      downloads: { state: "offered", finished: 2, unfinished: 2, unreadable: 1 },
    });
    expect((await everything(data))["results"][0]["outcome"]).toBe("changed");
    // What's new tells once they are in.
    const came = await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(connect(data, "renderer"), (c) =>
          c.watch({ of: { _tag: "queue" } }).pipe(
            Stream.filterMap((e) => {
              const queue = (e as Record<string, any>)["record"] as Record<string, any> | undefined;
              const d = updated(queue ?? { notices: [] })?.["params"]?.["imported"]?.["downloads"];
              return d?.state === "done" ? Result.succeed(d.came) : Result.failVoid;
            }),
            Stream.runHead,
          ),
        ),
      ),
    );
    expect(came).toMatchObject({ value: { finished: 2, unfinished: 2, missing: 1 } });

    const tasks = async () =>
      (
        await call(data, "find", {
          of: { _tag: "task", where: {} },
          page: { limit: 50 },
        })
      )["records"] as ReadonlyArray<Record<string, any>>;
    const here = new Map((await tasks()).map((t) => [t["summary"]?.["title"], t]));
    expect([...here.keys()].toSorted()).toEqual([
      "Old broke",
      "Old gone",
      "Old kept",
      "Old waiting",
    ]);
    expect(here.get("Old kept")).toMatchObject({
      state: { _tag: "done", ended: "2026-10-20T10:03:00.000000Z" },
      result: { state: "present" },
    });
    const pictures = () => site.requests.filter((r) => r.includes("/thumbnail/")).length;
    expect(pictures()).toBe(0);
    const ref = { _tag: "thumbnail", item: here.get("Old kept")!["item"] };
    expect(await call(data, "get", { ref })).toMatchObject({
      _tag: "thumbnail",
      bytes: Buffer.from(bytes).toString("base64"),
    });
    expect(pictures()).toBe(1);
    expect(here.get("Old gone")).toMatchObject({
      state: { _tag: "done" },
      result: { state: "not_found" },
    });
    expect(here.get("Old waiting")).toMatchObject({ want: "paused" });
    expect(here.get("Old broke")).toMatchObject({
      want: "paused",
      notices: [{ code: "failed_before", params: { said: "The connection dropped" } }],
    });

    // Had to the end: the download starts, finds the old file and makes none.
    const elsewhere = tempFolder("again");
    const added = await call(data, "add", {
      inputs: [{ _tag: "link", url: fixture.link("kept") }],
      choices: { folder: elsewhere },
    });
    const again = added["tasks"][0].ref;
    await call(data, "wait", { ref: again });
    const ended = await call(data, "get", { ref: again });
    expect(ended["state"]["_tag"]).toBe("done");
    expect(ended["notices"].map((n: Record<string, unknown>) => n["code"])).toEqual(["duplicate"]);
    expect(fs.readdirSync(elsewhere)).toEqual([]);

    // Resumed, it downloads into the folder it had.
    const waiting = here.get("Old waiting")!["ref"];
    await call(data, "edit", { batch: [{ ref: waiting, patch: { want: "go" } }] });
    await call(data, "wait", { ref: waiting });
    const resumed = await call(data, "get", { ref: waiting });
    expect(resumed["state"]["_tag"]).toBe("done");
    expect(path.dirname(resumed["outputs"][0]["files"][0])).toBe(folder);

    await Effect.runPromise(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);
    const second = startDaemon(data, ["--old-arroxy"], { home });
    await second.next("ready");
    expect((await tasks()).length).toBe(5);
    await Effect.runPromise(stop(data, "cli"));
    expect(await second.exited).toBe(0);
    expect(tree(old)).toEqual(before);
  } finally {
    await site.close();
  }
});
