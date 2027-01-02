// The person's Telegram bot as a whole: a real core with its bot, against a
// stand-in of Telegram (packages/fixture-site/src/telegram.ts) in which people
// write and press buttons.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { startTelegram, type Telegram } from "@arroxy/fixture-site/telegram";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };
const ref = { _tag: "telegram_bot" };
const sam = { id: 5_000_000_001, first_name: "Sam", username: "sam" };
const stranger = { id: 7, first_name: "Mallory" };

const one = fixture.item("one");
// Cut off halfway, the first time it is fetched.
const two = fixture.item("two", 1024 * 1024, 512 * 1024);
const slow = fixture.item("slow", 1024 * 1024, 512 * 1024);
const more = ["three", "four", "five", "eight", "nine"].map((id) => fixture.item(id));
const walled = ["six", "seven"].map((id) => ({ ...fixture.item(id), signIn: true as const }));

// Known to the person's proxy alone, so the bot reaches Telegram only through it.
const TELEGRAM = "telegram.fixture";

let site: fixture.Site;
let telegram: Telegram;
let daemon: Daemon;
let data: string;

const as = <A>(client: "cli" | "mcp", use: (s: Obj) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(Effect.scoped(Effect.flatMap(connect(data, client), use)));
const get = (client: "cli" | "mcp" = "cli"): Promise<Obj> =>
  as(client, (s) => s["call"]("get", { ref }));
const edit = (patch: Obj, client: "cli" | "mcp" = "cli", of: Obj = ref): Promise<Obj> =>
  as(client, (s) =>
    Effect.map(s["call"]("edit", { batch: [{ ref: of, patch }] }), (r: any) => r.results[0] as Obj),
  );
const tasks = (): Promise<ReadonlyArray<Obj>> =>
  as("cli", (s) =>
    Effect.map(s["call"]("find", { of: { _tag: "task", where: {} } }), (r: any) => r.records),
  );
const until = (so: (bot: Obj) => boolean): Promise<Obj> =>
  as("cli", (s) =>
    Effect.map(
      (s["watch"]({ of: ref }) as Stream.Stream<Obj, unknown>).pipe(
        Stream.filter((e) => e["_tag"] === "record" && so(e["record"])),
        Stream.runHead,
      ),
      (e) => (e as any).value.record as Obj,
    ),
  );
const start = async () => {
  // Nobody has said that they read what Arroxy is for, which holds up nothing sent to the bot.
  daemon = startDaemon(data, ["--telegram-url", `http://${TELEGRAM}`], { terms: false });
  await daemon.next("ready");
};
const stop = async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
};

beforeAll(async () => {
  telegram = await startTelegram({ id: 1234, username: "sams_arroxy_bot" });
  site = await fixture.start([one, two, slow, ...more, ...walled], {
    lists: [
      {
        id: "pl",
        kind: "playlist",
        title: "Fixture playlist",
        counted: true,
        entries: ["one", "four", "five"].map((item) => ({ item, title: `Fixture ${item}` })),
      },
      {
        id: "walled",
        kind: "playlist",
        title: "Hers",
        account: "sam",
        entries: [{ item: "eight" }],
      },
    ],
    beside: { [TELEGRAM]: Number(new URL(telegram.at).port) },
  });
  data = tempFolder("data");
  await start();
  const proxy = { _tag: "proxy", url: site.proxy };
  await edit({ value: proxy }, "cli", { _tag: "setting", key: "route" });
});
afterAll(async () => {
  await stop();
  await telegram.close();
  await site.close();
});
// Sam's bot, connected anew and as shipped, and Sam in its chat.
const connected = async () => {
  await edit({ disconnect: true });
  await edit({ asksFirst: "lists", about: "sent", progress: "delete" });
  await edit({ key: telegram.key() });
  telegram.person(sam).says(`/start ${(await get())["code"]["code"]}`);
  await until((b) => b["state"] === "connected");
  return telegram.person(sam);
};

it("the bot answers whoever brings the code made on the computer, once and nobody else, also after a restart, and its key is told to no one", async () => {
  expect(await edit({ key: "1234:wrong" })).toMatchObject({
    outcome: "refused",
    skipped: [{ code: "telegram_key_refused" }],
  });
  expect(await edit({ key: telegram.key() }, "mcp")).toMatchObject({
    skipped: [{ code: "person_only" }],
  });
  expect(await edit({ key: telegram.key() })).toMatchObject({ outcome: "changed" });
  const waiting = await get();
  expect(waiting).toMatchObject({ state: "connecting", username: "sams_arroxy_bot" });
  // Whoever had the code would be who the bot answers.
  const told = await get("mcp");
  expect(told).toMatchObject({ state: "connecting" });
  expect(Object.keys(told)).not.toEqual(expect.arrayContaining(["code"]));

  const code = waiting["code"]["code"] as string;
  telegram.person(stranger).says("/start");
  telegram.person(stranger).says("/start 0000000000");
  telegram.person(stranger).says(`/start ${code}`, { group: -100 });
  telegram.person(sam).says(`/start ${code}`);
  await telegram.person(sam).sees((m) => m.bold.includes("Connected to Arroxy on your computer."));
  expect(await until((b) => b["state"] === "connected")).toMatchObject({
    person: { name: "Sam", username: "sam" },
  });
  telegram.person(stranger).says(`/start ${code}`);

  await stop();
  await start();
  telegram.person(stranger).says("hello");
  telegram.person(sam).says("hello");
  await telegram.person(sam).sees((m) => m.text.startsWith("Send me a link"));
  expect(telegram.person(stranger).messages()).toEqual([]);

  const key = Buffer.from(telegram.key());
  const holding = fs
    .readdirSync(data, { recursive: true, encoding: "utf8" })
    .filter((f) => fs.statSync(path.join(data, f)).isFile())
    .filter((f) => fs.readFileSync(path.join(data, f)).includes(key));
  expect(holding).toEqual([path.join("telegram-key", "bot.json")]);
  expect(JSON.stringify(await get())).not.toContain(telegram.key());

  expect(await edit({ disconnect: true })).toMatchObject({ outcome: "changed" });
  expect(await get()).toMatchObject({ state: "none" });
  expect(fs.readdirSync(path.join(data, "telegram-key"))).toEqual([]);
});

it("a link sent to the bot is downloaded once, its message following it to the end over a restart, and what the person has already is downloaded again only as they press", async () => {
  const chat = await connected();
  // Begun at the computer first, which makes it no less the one they sent.
  await as("cli", (s) =>
    s["call"]("add", { inputs: [{ _tag: "link", url: fixture.link("two") }] }),
  );
  const sent = chat.says(`look at this: ${fixture.link("two")}`);
  const half = await chat.sees((m) => m.bold.includes("Fixture two") && m.text.includes("50%"));
  expect(half.text).toContain("isn't downloaded twice");
  expect(half.buttons).toEqual([["Profile: Everything"], ["Pause", "Cancel"]]);

  telegram.ages(half.id);

  // Sent while nothing answers, it waits at Telegram.
  await stop();
  chat.says(fixture.link("one"));
  await start();
  // Its end is a message of its own, so that the phone rings, and takes the place
  // of the one before.
  const done = await chat.sees(
    (m) => m.id !== half.id && m.text.startsWith("✅ Fixture two is done\n"),
  );
  expect(done.text).toMatch(/\n.+ · 1 MB\nOn your computer, in the folder /);
  expect(done.to).toBe(sent);
  await chat.sees((m) => m.text.startsWith("✅ Fixture one is done\n"));
  const only = (title: string) =>
    chat.sees(() => chat.messages().filter((m) => m.bold.includes(title)).length === 1);
  await only("Fixture one");
  // Telegram keeps an old one, which then names the download alone, and the bot works on.
  await chat.sees((m) => m.id === half.id && m.text === "Fixture two" && m.buttons.length === 0);
  expect(await get()).not.toHaveProperty("trouble");
  // One that followed its download may read done for the moment until it goes.
  await chat.sees(() => chat.messages().filter((m) => m.text.startsWith("✅")).length === 2);
  // What using Arroxy means, said under the first download alone.
  expect(chat.messages().filter((m) => m.text.startsWith("By using Arroxy"))).toHaveLength(1);
  expect(
    chat
      .messages()
      .map((m) => m.text)
      .join(),
  ).not.toContain(path.dirname(data));
  expect(await tasks()).toHaveLength(2);

  chat.says(fixture.link("one"));
  const had = await chat.sees((m) => m.buttons.some((row) => row.includes("Download it again")));
  expect(had.text).toBe("You have Fixture one already.");
  expect(await chat.presses("Download it again")).toBeUndefined();
  await chat.sees(() => !chat.messages().some((m) => m.id === had.id));

  // A copy with another profile is made once, however often it is tapped.
  const before = (await tasks()).length;
  await chat.presses("Download with another profile");
  await chat.presses("All profiles");
  const offered = await chat.sees((m) => m.buttons.flat().includes("Documents"));
  const tap = () => chat.presses("Documents", { of: offered.id });
  expect(await Promise.all([tap(), tap()])).toEqual([undefined, undefined]);
  expect(await tasks()).toHaveLength(before + 1);

  // Each link that fails is said in its card, and by a message of its own only
  // as an answer to a card that said something else before.
  const failures = (answers = false) =>
    chat
      .messages()
      .filter((m) => m.text.startsWith("❌ https://nothing.example/"))
      .filter((m) => (m.to !== undefined) === answers).length;
  chat.says(["a", "b", "c"].map((f) => `https://nothing.example/${f}`).join(" "));
  await chat.sees(() => failures() === 3);
  chat.says("/status");
  await chat.sees((m) => m.bold.includes("Needs you") && m.text.includes("nothing.example/a"));
  expect(failures()).toBe(3);
  const told = failures(true);
  await chat.presses("Try again");
  await chat.sees(() => failures(true) === told + 1);
});

it("another profile picked in the chat makes the download again as that one says, and its site's links get it only once the person says always, until they undo it", async () => {
  const chat = await connected();
  // One that has nothing yet has nothing to start over, and is no less picked.
  await edit({ want: "paused" }, "cli", { _tag: "queue" });
  chat.says(fixture.link("nine"));
  await chat.sees((m) => m.buttons.flat().includes("Profile: Everything"));
  await chat.presses("Profile: Everything");
  await chat.sees((m) => m.buttons.flat().includes("1080p video"));
  expect(await chat.presses("1080p video")).toBeUndefined();
  await chat.sees((m) => m.text.includes("This link has no video"));
  await chat.presses("Not now");
  await edit({ want: "go" }, "cli", { _tag: "queue" });

  chat.says(fixture.link("slow"));
  const half = await chat.sees((m) => m.bold.includes("Fixture slow") && m.text.includes("50%"));
  await chat.presses("Profile: Everything");
  await chat.sees((m) => m.id === half.id && m.text.includes("Which profile?"));
  await chat.presses("All profiles");
  await chat.sees((m) => m.id === half.id && m.buttons.flat().includes("Documents"));
  await chat.presses("Documents");
  await chat.sees((m) => m.text.startsWith("✅ Fixture slow is done\n"));
  const made = (await tasks()).find((t) => t["name"] === "Fixture slow")!;
  expect(made).toMatchObject({ readsProfile: "builtin.documents", epoch: 2 });

  const siteOf = async () =>
    (
      await as("cli", (s) =>
        Effect.map(s["call"]("find", { of: { _tag: "site", where: {} } }), (r: any) => r.records),
      )
    ).map((r: Obj) => r["spec"]["profile"]);
  expect(await siteOf()).toEqual([]);
  await chat.presses("Always use it for");
  await chat.sees((m) => m.text.startsWith("From now on") && m.bold.includes("Documents"));
  expect(await siteOf()).toEqual(["builtin.documents"]);
  await chat.presses("Undo");
  await chat.sees((m) => m.text.startsWith("Undone."));
  expect(await siteOf()).toEqual([]);
});

it("where the person set the bot to ask first, in the chat itself, a link and a playlist wait for their word, which can be another profile, fewer videos or no", async () => {
  const chat = await connected();
  // One of the playlist's, which the person has then.
  // As shipped it asks of lists alone, the one a link to a video was opened from too.
  chat.says(fixture.inListLink("one", "pl"));
  await chat.sees(
    (m) => m.bold.includes("Fixture playlist") && m.buttons.flat().includes("Choose which…"),
  );
  await chat.presses("Just that video");
  await chat.sees((m) => /^(✅ Fixture one is done|You have Fixture one already)/.test(m.text));
  // Two of one playlist's each have a question, and a playlist only its owner
  // may read leaves the video it was opened at to be had.
  const from = chat.messages().at(-1)!.id;
  const asks = (title: string) => (m: { readonly id: number; readonly text: string }) =>
    m.id > from && m.text.includes(`one of them: Fixture ${title}`);
  chat.says(`${fixture.inListLink("one", "pl")} ${fixture.inListLink("four", "pl")}`);
  await chat.sees(asks("one"));
  await chat.sees(asks("four"));
  for (const _ of ["one", "four"]) {
    await chat.presses("Not now");
    await chat.sees((m) => m.id > from && m.text.endsWith("Not downloaded."));
  }
  chat.says(fixture.inListLink("eight", "walled"));
  await chat.sees((m) => m.text.includes("Waiting for a sign-in"));
  await chat.presses("Just that video");
  await chat.sees((m) => m.text.startsWith("✅ Fixture eight is done\n"));
  chat.says("/settings");
  await chat.sees((m) => m.buttons.flat().includes("✋ Ask before: Only playlists"));
  await chat.presses("✋ Ask before: Only playlists");
  await chat.presses("Always");
  await chat.sees((m) => m.buttons.flat().includes("✋ Ask before: Always"));
  expect(await get()).toMatchObject({ asksFirst: "always" });

  chat.says(fixture.link("three"));
  const asked = await chat.sees((m) => m.buttons.flat().some((b) => b.startsWith("Download: ")));
  expect(asked.bold).toEqual(["Fixture three"]);
  await chat.presses("Another profile");
  await chat.sees((m) => m.id === asked.id && m.text.includes("Which profile?"));
  await chat.presses("All profiles");
  await chat.sees((m) => m.id === asked.id && m.buttons.flat().includes("Documents"));
  await chat.presses("Documents");
  await chat.sees((m) => m.buttons.flat().some((b) => b.startsWith("Download: Documents")));
  // Its first message stays, and says no more than what it was.
  await edit({ progress: "keep" });
  await chat.presses("Download: Documents");
  await chat.sees((m) => m.text.startsWith("✅ Fixture three is done\n"));
  await chat.sees(
    (m) => m.id === asked.id && /^Fixture three\n.+$/.test(m.text) && m.buttons.length === 0,
  );

  chat.says(fixture.listLink("pl"));
  const list = await chat.sees(
    (m) => m.bold.includes("Fixture playlist") && m.buttons.flat().includes("Choose which…"),
  );
  expect(list.text).toMatch(/3 .+\nYou have 1 of them already\.$/);
  // One picked by name, then what is left.
  await chat.presses("Choose which…");
  await chat.sees((m) => m.buttons.flat().includes("1. Fixture one · have it"));
  await chat.presses("2. Fixture four");
  await chat.sees((m) => m.buttons.flat().includes("✓ 2. Fixture four"));
  await chat.presses("Download this one");
  await chat.sees((m) => m.text.startsWith("✅ Fixture playlist is done\nIt is on your computer."));
  chat.says(`${fixture.listLink("pl")}?rest`);
  await chat.sees((m) => m.text.includes("You have 2 of them already."));
  await chat.presses("Download the other one");
  await chat.sees((m) =>
    m.text.startsWith("✅ Fixture playlist is done\nAll 3 are on your computer."),
  );

  chat.says(fixture.link("three") + "?again");
  await chat.sees((m) => m.id > list.id && m.buttons.flat().includes("Not now"));
  const before = (await tasks()).length;
  await chat.presses("Not now");
  await chat.sees((m) => m.text.endsWith("Not downloaded."));
  expect(await tasks()).toHaveLength(before - 1);
});

it("what was added at the computer is told only while the person wants to hear of every download, also where they heard of it before", async () => {
  const chat = await connected();
  await edit({ about: "all" });
  const secret = "https://nothing.example/secret";
  const { tasks: added }: Obj = await as("cli", (s) =>
    s["call"]("add", { inputs: [{ _tag: "link", url: secret }] }),
  );
  await chat.sees((m) => m.text.startsWith(`❌ ${secret}`));
  await edit({ about: "sent" });
  const task = added[0].ref as Obj;
  await edit({ retry: true }, "cli", task);
  await as("cli", (s) => s["call"]("wait", { ref: task }));
  // Told in the order they ended.
  chat.says("https://nothing.example/mine https://nothing.example/mine2");
  await chat.sees((m) => m.text.startsWith("❌ https://nothing.example/mine2"));
  await chat.presses("Try again");
  await chat.sees(
    (m) => m.to !== undefined && m.text.startsWith("❌ https://nothing.example/mine"),
  );
  expect(chat.messages().filter((m) => m.text.includes("secret"))).toHaveLength(1);
});

it("downloads that come to wait for one sign-in are told of in one message, once, also after a restart", async () => {
  const chat = await connected();
  await edit({ about: "all" });
  await as("cli", (s) =>
    s["call"]("add", {
      inputs: ["six", "seven"].map((id) => ({ _tag: "link", url: fixture.link(id) })),
    }),
  );
  const told = await chat.sees((m) => m.bold.includes("2 downloads wait"));
  expect(told.text).toContain("Never send a password here.");
  await stop();
  await start();
  chat.says("/status");
  await chat.sees((m) => m.bold.includes("Needs you") && m.text.includes("item/six"));
  expect(chat.messages().filter((m) => m.text.includes("downloads wait"))).toHaveLength(1);
});

it("a bot whose key works no more, that another program took or that the person stopped is said on the queue until they dismiss it or put it right, and what ended meanwhile is told then", async () => {
  const chat = await connected();
  const said = (): Promise<ReadonlyArray<Obj>> =>
    as("cli", (s) =>
      Effect.map(s["call"]("get", { ref: { _tag: "queue" } }), (q: any) =>
        q.notices.filter((n: Obj) => n["actions"].some((a: Obj) => a["code"] === "show_telegram")),
      ),
    );
  expect(await said()).toEqual([]);

  const key = telegram.newKey();
  await until((b) => b["trouble"] === "key");
  const [gone] = await said();
  expect(gone).toMatchObject({ code: "telegram_key_gone", needsPerson: true });
  await edit({ dismiss: [gone!["id"]] }, "cli", { _tag: "queue" });
  expect(await said()).toEqual([]);
  await edit({ key });
  chat.says("one");
  await chat.sees((m) => m.text.startsWith("Send me a link"));

  telegram.trouble("webhook");
  await until((b) => b["trouble"] === "taken");
  expect(await said()).toMatchObject([{ code: "telegram_bot_taken", needsPerson: true }]);
  telegram.trouble("none");
  await edit({ tryNow: true });
  expect(await said()).toEqual([]);

  await edit({ about: "all" });
  chat.stops();
  await as("cli", (s) =>
    s["call"]("add", { inputs: [{ _tag: "link", url: fixture.link("eight") }] }),
  );
  await until((b) => b["trouble"] === "stopped");
  // One that failed and was removed before the person could hear of it.
  const lost = "https://nothing.example/lost";
  await as("cli", (s) =>
    Effect.flatMap(
      s["call"]("add", { inputs: [{ _tag: "link", url: lost }] }) as Effect.Effect<Obj>,
      ({ tasks: [{ ref }] }: Obj) =>
        Effect.andThen(
          s["call"]("wait", { ref }),
          s["call"]("remove", { batch: [{ ref }] }) as Effect.Effect<unknown>,
        ),
    ),
  );
  const [stopped, ...rest] = await said();
  expect(rest).toEqual([]);
  expect(stopped).toMatchObject({ code: "telegram_bot_stopped" });
  expect(stopped).not.toHaveProperty("needsPerson");
  chat.says("/status");
  await chat.sees(
    (m) => m.bold.includes("Fixture eight is done") || m.text.includes("Fixture eight is done"),
  );
  await chat.sees((m) => m.text === `❌ ${lost} couldn't be downloaded`);
  await until((b) => b["trouble"] === undefined);
  expect(await said()).toEqual([]);
});
