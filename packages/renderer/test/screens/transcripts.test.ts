// The Transcripts page on a real core, as a user looks for what a video said.
// Shows: transcripts, details, library.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Browser, Locator } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, onTestFinished, test } from "vitest";
import { withCore } from "./atScale.ts";
import { journey, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

// oxlint-disable-next-line typescript/no-explicit-any -- the contract's records, read as JSON
type Rec = any;

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/**
 * Two AIs on this computer, `/baker` and `/miller`, hand-written after OpenAI's
 * documents: each translates every line it is given, but for the one Baker
 * leaves out each time, and says so of anything else.  Miller takes a key, so it
 * may cost money.  `asked`: how often each was given words; none answers before it
 * `mayAnswer`, so that what the page shows meanwhile is there to be seen.  One that
 * `refuses` finds every text too long.
 */
const twoAis = async () => {
  const asked = { baker: 0, miller: 0 };
  const refuses = { baker: false, miller: false };
  const free = { baker: Promise.withResolvers<void>(), miller: Promise.withResolvers<void>() };
  const server = http.createServer(async (q, r) => {
    let body = "";
    for await (const c of q) body += String(c);
    const who = q.url!.startsWith("/baker") ? "baker" : "miller";
    if (q.method === "GET") {
      r.setHeader("content-type", "application/json");
      return r.end(JSON.stringify({ data: [{ id: `${who}-1` }] }));
    }
    asked[who]++;
    const lines = [...body.matchAll(/(?<=^|[^\d])(\d+)\| ([^\\"<]+)/g)].filter(
      ([, , said]) => who === "miller" || !said!.startsWith("Measure"),
    );
    const content =
      lines.map(([, n, said]) => `${n}| ${who}: ${said}`).join("\n") || `${who} says so`;
    await free[who].promise;
    if (refuses[who]) {
      r.writeHead(400, { "content-type": "application/json" });
      const error = {
        message: "maximum context length is 10 tokens",
        code: "context_length_exceeded",
      };
      return r.end(JSON.stringify({ error }));
    }
    r.setHeader("content-type", "text/event-stream");
    for (const [delta, finish_reason] of [
      [{ role: "assistant", content }, null],
      [{}, "stop"],
    ])
      r.write(
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: `${who}-1`, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      );
    r.end("data: [DONE]\n\n");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mayAnswer = (who: keyof typeof free, yes = true) =>
    yes ? free[who].resolve() : void (free[who] = Promise.withResolvers<void>());
  return { asked, refuses, mayAnswer, at: { baker: `${at}/baker/v1`, miller: `${at}/miller/v1` } };
};

/**
 * Opens a silent sound of two minutes, made here as `name` in `folder`, as a
 * person opens a file of theirs, with a transcript put in the core's own database:
 * a test's core has no tool that reads or makes one.
 */
const openSound = async (data: string, folder: string, name: string, source = "file") => {
  const rate = 8000;
  const size = rate * 120;
  const sound = Buffer.alloc(44 + size, 128);
  sound.write("RIFF");
  sound.writeUInt32LE(36 + size, 4);
  sound.write("WAVEfmt ", 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(rate, 24);
  sound.writeUInt32LE(rate, 28);
  sound.writeUInt16LE(1, 32);
  sound.writeUInt16LE(8, 34);
  sound.write("data", 36);
  sound.writeUInt32LE(size, 40);
  const at = path.join(folder, `${name}.wav`);
  writeFileSync(at, sound);
  const ref = { _tag: "found_file" };
  const opened = await withCore(
    data,
    (c) => c.call("edit", { batch: [{ ref, patch: { path: at } }] }) as Effect.Effect<Rec>,
  );
  const { id } = opened.results[0].created;
  const times = new Int32Array([1, 4, 60, 64, 110, 115].map((s) => s * 1000));
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  db.prepare(
    `INSERT INTO library_transcripts
      (found, source, language, in_spoken_language, made_by, timed_to, made, current, text, times)
      VALUES (?, ?, 'en', 1, '{}', ?, 1, 1, ?, ?)`,
  ).run(
    id,
    source,
    id,
    "Welcome to the workshop.\nMeasure twice, cut once.\nThanks for watching.",
    new Uint8Array(times.buffer),
  );
  db.close();
};

/** Puts a playlist of the one downloaded video in the core's own database, and answers the set of what it holds. */
const listOf = async (data: string, title: string) => {
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  const { site, id } = db
    .prepare("SELECT item_site AS site, item_id AS id FROM library_results WHERE deleted IS NULL")
    .get() as { site: string; id: string };
  db.prepare(
    `INSERT INTO library_items (site, id, link, catalog, shown, chip, newest, things)
      VALUES (?, 'PL', '', ?, 'entry', 'videos', 1, 1)`,
  ).run(site, JSON.stringify({ title }));
  db.prepare(
    `INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
      VALUES (?, 'PL', 'playlist', 0, 0, 1)`,
  ).run(site);
  db.prepare(
    "INSERT INTO library_holds (list_site, list_id, site, id, since) VALUES (?, 'PL', ?, ?, 1)",
  ).run(site, site, id);
  db.close();
  return { _tag: "item", where: { list: [{ site, id: "PL" }] } };
};

// Arroxy's own translator as a core with its list has it, hand-written after
// the contract (`TextModelRecord`): a test's core has none.
const ownTranslator = {
  _tag: "text_model",
  ref: { _tag: "text_model", id: "tinytranslate" },
  revision: "1",
  message: "tinytranslate",
  notices: [],
  actions: [],
  does: "translation",
  by: "Someone",
  licence: "MIT",
  size: 0,
  languages: [
    { language: "de", mark: "good", state: "not_here", size: 1 },
    { language: "uk", mark: "weak", state: "not_here", size: 1 },
  ],
};
/** Puts it in the frame that answers the window's watch of such models. */
const withTranslator = (frame: string, asked: string | undefined) => {
  if (!asked?.includes('"text_model"') || !frame.includes('"live"')) return frame;
  const f = JSON.parse(frame) as { values: Array<Rec> };
  const live = f.values.findIndex((v) => v._tag === "live");
  const { cursor } = f.values[live];
  f.values.splice(live, 0, { _tag: "record", cursor, view: 1, record: ownTranslator });
  return `${JSON.stringify(f)}\n`;
};

test("Transcripts finds the videos that say a word, and a press on a place opens the text there, of one removed from Downloads too, and leads back to the list where it was scrolled; no key press, no Try again and no Ask again has the text go to an AI before the page says which and where the words go, nor does a No keep the AI picked, and a place found opens the text it was found in, not the translation read last; and the player in a thing's details takes its keys with the focus on its own buttons and its place line, and keeps a note being written there for when it is opened again, though its player was closed", async () => {
  // So little height that the two videos found don't fit.
  const { page: p, scenario, a11y } = await journey(browser, "fresh", { width: 1100, height: 240 });
  await withCore(scenario.data, (c) => {
    const call = (method: string, payload: object): Effect.Effect<Rec, unknown> =>
      c.call(method, payload);
    return Effect.gen(function* () {
      const [older] = yield* Effect.forEach(["subtitled", "watch-0"], (id) =>
        Effect.gen(function* () {
          const { tasks } = yield* call("add", {
            inputs: [{ _tag: "link", url: `http://fixture.test/item/${id}` }],
            choices: { kind: "subtitles" },
          });
          const ref = { _tag: "task", id: tasks[0].ref.id };
          yield* call("wait", { ref });
          return ref;
        }),
      );
      yield* call("remove", { batch: [{ ref: older }] });
    });
  });
  await routeCore(p, undefined, withTranslator);
  await p.getByRole("button", { name: "Transcripts", exact: true }).click();
  await p.getByRole("searchbox", { name: "Search what your videos say" }).fill("workshop");
  await expect(p.getByText("Found in 2 videos")).toBeVisible();
  const last = p.getByRole("list", { name: "Where it says it" }).last().getByRole("button");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  const text = p.getByRole("region", { name: "Fixture subtitled" });
  await expect(text.locator("mark")).toHaveText("workshop");
  await expect(text.getByText("Thanks for watching.")).toBeAttached();
  await a11y("a place found");
  await p.keyboard.press("Escape");
  await expect(text).toHaveCount(0);
  await expect(last).toBeInViewport();
  await expect(last).toBeFocused();
  // Its files removed by an agent, say: no download tells of it.
  await withCore(scenario.data, (c) => {
    const call = (method: string, payload: object): Effect.Effect<Rec, unknown> =>
      c.call(method, payload);
    return Effect.gen(function* () {
      const found = yield* call("find", {
        of: { _tag: "result", where: { text: "workshop", kind: ["subtitles"] } },
      });
      const gone = found.records.find((r: Rec) => r.item?.id === "subtitled");
      yield* call("remove", { batch: [{ ref: gone.ref }] });
    });
  });
  await expect(p.getByText("Found in 1 video")).toBeVisible();

  const ais = await twoAis();
  const translator = (value?: unknown) =>
    withCore(scenario.data, (c) => {
      const ref = { _tag: "setting", key: "translator" };
      return Effect.gen(function* () {
        if (value !== undefined) yield* c.call("edit", { batch: [{ ref, patch: { value } }] });
        return (yield* c.call("get", { ref })).spec.value;
      }) as Effect.Effect<Rec>;
    });
  const [baker, miller] = await withCore(scenario.data, (c) =>
    Effect.forEach(["baker", "miller"] as const, (name) =>
      Effect.map(
        c.call("edit", {
          batch: [
            {
              ref: { _tag: "ai_service" },
              patch: { address: ais.at[name], name, ...(name === "miller" && { key: "pretend" }) },
            },
          ],
        }) as Effect.Effect<Rec>,
        (r) => ({ service: r.results[0].created.id, model: `${name}-1` }),
      ),
    ),
  );
  await translator(baker);
  await p.setViewportSize({ width: 1100, height: 760 });
  // A file of the person's own, found by the same word.
  const folder = mkdtempSync(path.join(realpathSync(tmpdir()), "arroxy-talk-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  await openSound(scenario.data, folder, "Talk");
  await p.reload();
  await p.getByRole("button", { name: "Transcripts", exact: true }).click();
  await p.getByRole("searchbox", { name: "Search what your videos say" }).fill("workshop");
  const talk = p.getByRole("region", { name: "Talk" });
  const place = p
    .getByRole("article", { name: "Talk" })
    .getByRole("list", { name: "Where it says it" })
    .getByRole("button");
  await place.click();
  await talk.getByRole("button", { name: "Translate", exact: true }).click();
  const languages = p.getByRole("searchbox", { name: "Search languages" });
  await languages.fill("German");
  await languages.press("Enter");
  await expect(talk.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  ais.mayAnswer("baker");
  // Baker leaves one line out; then another is picked in Settings, and the text still names Baker.
  await expect(talk.getByText("1 line isn't translated")).toBeVisible();
  await translator(miller);
  // Its title names who translates now, once the window has heard.
  const redo = talk.getByRole("button", { name: "Translate again with…" });
  await expect(redo).toHaveAttribute("title", /^miller-1/);
  const goes = /^miller-1.*goes to miller/;
  // The bar's, and that of the line.
  const again = talk.getByRole("button", { name: "Try again" });
  await expect(again).toHaveCount(2);
  for (const n of [0, 1]) {
    await again.nth(n).click();
    await expect(talk.getByText(goes)).toBeVisible();
    await talk.getByRole("button", { name: "Cancel" }).click();
  }
  expect(ais.asked.miller).toBe(0);
  // One picked here isn't kept without a yes.
  await translator("computer");
  await expect(redo).toHaveAttribute("title", /^tinytranslate/);
  await redo.click();
  await p.getByRole("button", { name: "miller", exact: true }).click();
  await p.getByRole("option", { name: "miller-1" }).click();
  await expect(talk.getByText(goes)).toBeVisible();
  await a11y("another AI asked about");
  expect(await translator()).toBe("computer");
  // A weak language's question waits for a press of its own.
  await talk.getByRole("button", { name: "Translate", exact: true }).click();
  await languages.fill("Ukrainian");
  await languages.press("Enter");
  await expect(p.getByText("tinytranslate may be less exact in Ukrainian")).toBeVisible();
  await expect(p.getByRole("button", { name: "Translate anyway" })).toBeEnabled();
  await p.keyboard.press("Escape");
  // With the yes, it is kept and has the words.
  await talk.getByRole("group", { name: "Translate again" }).getByRole("button").first().click();
  await expect(talk.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  ais.mayAnswer("miller");
  await expect(talk.getByText("miller: Measure twice, cut once.")).toBeVisible();
  await expect.poll(() => translator()).toEqual(miller);

  // One that ended says who it was asked of; another picked since gets nothing before a yes.
  ais.refuses.miller = true;
  await talk.getByRole("button", { name: "Translate", exact: true }).click();
  await languages.fill("Ukrainian");
  await languages.press("Enter");
  await expect(talk.getByText("longer than this model can read", { exact: false })).toBeVisible();
  const given = ais.asked.baker;
  await translator(baker);
  await expect(redo).toHaveAttribute("title", /^baker-1/);
  await expect(talk.getByText(/^miller-1/)).toBeVisible();
  await again.click();
  await expect(talk.getByText(/^baker-1.*goes to baker/)).toBeVisible();
  expect(ais.asked.baker).toBe(given);
  await talk.getByRole("button", { name: "Cancel" }).click();

  // A translation read by itself has no bar of another language over it.
  await talk.getByRole("button", { name: "Language: English" }).click();
  await p.getByRole("menuitemradio", { name: /^German/ }).click();
  await expect(p.getByRole("menu")).toHaveCount(0);
  await expect(talk.getByText("Measure twice", { exact: false })).toHaveCount(1);
  await expect(talk.getByText("Ukrainian")).toHaveCount(0);
  await p.keyboard.press("Escape");
  await place.click();
  await expect(talk.locator("mark")).toHaveText("workshop");

  // Wherever Ask again stands, so does who would be asked.
  const set = (key: string, value: unknown) =>
    withCore(scenario.data, (c) =>
      c.call("edit", { batch: [{ ref: { _tag: "setting", key }, patch: { value } }] }),
    );
  ais.mayAnswer("baker", false);
  await set("answers_model", baker);
  await talk.locator("mark").click();
  await p.getByRole("button", { name: "Explain", exact: true }).click();
  await talk.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(talk.getByRole("button", { name: "Ask again" })).toBeVisible();
  await expect(talk.getByText(/goes to baker/)).toBeVisible();
  ais.mayAnswer("baker");
  await talk.getByRole("button", { name: "Ask again" }).click();
  await talk.getByRole("textbox", { name: "Ask more about it" }).fill("Which one?");
  await p.keyboard.press("Enter");
  await expect(talk.getByText(/^About .*Which one\?$/)).toBeVisible();
  await expect(talk.getByRole("textbox", { name: "Ask about this video" })).toBeFocused();

  // The ready questions shown are one press away in a chat that has begun, the person's own among them.
  const own = { name: "Tools", ask: "List every tool" };
  await set("ready_questions", { shown: ["points"], own: [own] });
  const readyOnes = talk.getByRole("button", { name: "Ready questions" });
  await expect(readyOnes).toBeEnabled();
  await readyOnes.click();
  await expect(p.getByRole("menuitem")).toHaveText(["Key points", own.name]);
  await p.getByRole("menuitem", { name: own.name }).click();
  await expect(talk.getByText(own.ask, { exact: true })).toBeVisible();

  // Of several, a No to what it may cost sends nothing and keeps no pick.
  await openSound(scenario.data, folder, "Speech", "speech");
  // Read last has what was read, until it is taken off; the Library has the list.
  await p.reload();
  await p.getByRole("button", { name: "Transcripts", exact: true }).click();
  const read = p.getByRole("region", { name: "Read last" });
  await expect(read.getByRole("article")).toHaveCount(1);
  await read.getByRole("button", { name: "More for Talk" }).click();
  await p.getByRole("menuitem", { name: "Remove from Read last" }).click();
  await expect(read).toHaveCount(0);
  await p.getByRole("button", { name: /^Choose from the Library/ }).click();
  const withOne = p.getByRole("grid", { name: "Library" }).getByRole("row");
  await expect(withOne).toHaveCount(1);
  const inLibrary = p.getByPlaceholder("Title, artist or file");
  await inLibrary.fill("cut once");
  await expect(p.getByText("No name here has “cut once” in it.")).toBeVisible();
  await expect(p.getByRole("button", { name: "Said in 3 videos" })).toBeVisible();
  await withCore(scenario.data, (c) =>
    c.call("edit", { batch: [{ ref: { _tag: "own_folder" }, patch: { path: folder } }] }),
  );
  await translator(baker);
  const asked = ais.asked.miller;
  await p.reload();
  await p.getByRole("button", { name: "Library", exact: true }).click();
  const entries = p.getByRole("grid", { name: "Library" }).getByRole("row");
  await expect(entries).toHaveCount(3);
  // The player's keys work with the focus on its own buttons and its place line, in a pane that scrolls by the arrows.
  await p.getByRole("row", { name: /^Talk/ }).click();
  const player = p.getByRole("group", { name: "Video player" });
  const [play, pause] = ["Play", "Pause"].map((name) =>
    player.getByRole("button", { name, exact: true }),
  ) as [Locator, Locator];
  await play.click();
  await expect(pause).toBeVisible();
  const volume = () => p.locator("video").evaluate((v: HTMLVideoElement) => v.volume);
  await p.keyboard.press("ArrowDown");
  await expect.poll(volume).toBe(0.95);
  await player.getByRole("slider", { name: "Place in the video" }).focus();
  await p.keyboard.press("k");
  await expect(play).toBeVisible();
  await a11y("the player in a thing's details");
  const note = p.getByRole("textbox", { name: /^Note at/ });
  await p.keyboard.press("n");
  await note.fill("Cut twice");
  await p
    .getByRole("row", { name: /^(?!Talk)/ })
    .first()
    .click();
  await p.getByRole("button", { name: "Stop and close" }).click();
  await expect(note).toHaveCount(0);
  await p.getByRole("row", { name: /^Talk/ }).click();
  await expect(note).toHaveValue("Cut twice");
  await note.press("Escape");
  await expect(note).toHaveCount(0);
  await entries.first().click();
  await p.keyboard.press("ControlOrMeta+a");
  // The subtitles downloaded without their video among them.
  await p.getByRole("button", { name: "Translate (3)…" }).click();
  await p.getByRole("button", { name: "Another model…" }).click();
  await p.getByRole("button", { name: "miller", exact: true }).click();
  await p.getByRole("option", { name: "miller-1" }).click();
  await languages.fill("Ukrainian");
  await languages.press("Enter");
  const question = p.getByRole("dialog", { name: "Translate 3 transcripts?" });
  await expect(question.getByText(goes)).toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect(await translator()).toEqual(baker);
  expect(ais.asked.miller).toBe(asked);

  // A playlist with the one video downloaded, which waits behind the person's own file.
  ais.mayAnswer("baker", false);
  const held = await listOf(scenario.data, "Workshops");
  await withCore(scenario.data, (c) => {
    const call = (method: string, payload: object): Effect.Effect<Rec, unknown> =>
      c.call(method, payload);
    return Effect.gen(function* () {
      const { records } = yield* call("find", { of: { _tag: "item", where: { text: "Talk" } } });
      for (const ref of [records[0].found[0].ref, held])
        yield* call("edit", { batch: [{ ref, patch: { translate: { to: "uk" } } }] });
    });
  });
  await p.reload();
  // Its name says too that transcripts are being made.
  await p.getByRole("button", { name: /^Transcripts/ }).click();
  const line = p.getByRole("region", { name: "Making transcripts" });
  await expect(line.getByRole("button", { name: "Stop all 2" })).toBeVisible();
  await p.getByRole("button", { name: "Library", exact: true }).click();
  await p.getByRole("row", { name: /^Workshops/ }).click();
  await p.getByRole("button", { name: "Open in Transcripts" }).click();
  const its = line.filter({ hasText: "Waits its turn" });
  await its.getByRole("button", { name: "Stop making the transcript" }).click();
  await expect(its).toHaveCount(0);
  // The file's own goes on, and is there once the AI answers.
  ais.mayAnswer("baker");
  // It was opened in the Library, so that is where it leads back to.
  await p.keyboard.press("Escape");
  await expect(p.getByRole("row", { name: /^Workshops/ })).toBeVisible();
  await p.getByRole("button", { name: /^Transcripts/ }).click();
  await p.getByRole("searchbox", { name: "Search what your videos say" }).fill("workshop");
  await place.click();
  await talk.getByRole("button", { name: "Language: English" }).click();
  await p.getByRole("menuitemradio", { name: /^Ukrainian/ }).click();
  await expect(talk.getByText("baker: Thanks for watching.")).toBeVisible();

  // One heard in the wrong language can be made again from the line that says the language.
  await p.keyboard.press("Escape");
  await p.getByRole("article", { name: "Speech" }).getByRole("button").first().click();
  const speech = p.getByRole("region", { name: "Speech" });
  await expect(speech.getByRole("button", { name: "Not English?" })).toBeVisible();
});
