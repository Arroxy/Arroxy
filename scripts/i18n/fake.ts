// What the translation script's tests stand in for the models and the repo:
// a throwaway project folder with small English sources, a model that
// answers from a function of the strings it is asked, and a fake `spawn`
// that plays `claude` and `codex` the way their command lines do.  Nothing
// here reaches a real model, a process or the network.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Source } from "../../packages/client/src/catalogSource.ts";
import { jsonText, localesOf, PACKAGES } from "../i18n.ts";
import type { Model, Ran, Spawn } from "./models.ts";
import type { Item } from "./prompts.ts";
import { saveGlossary } from "./state.ts";

const folders: Array<string> = [];

/** Removes the project folders made so far. */
export const cleanup = () => {
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
};

export const note = (what: string) => `Button in the toolbar that ${what}.`;

/** The small English sources of the three packages. */
export const english: Record<(typeof PACKAGES)[number], Source> = {
  client: {
    a: { text: "Pause", note: note("holds a download"), limit: 10 },
    b: { text: "Open {name}", note: note("opens the named file") },
    c: { text: "Stop", note: note("stops a download") },
    count: {
      text: "{count, plural, one {# video} other {# videos}}",
      note: "Line under the queue that says how many videos are in it.",
    },
  },
  renderer: {
    d: { text: "Resume", note: note("resumes a paused download") },
    e: { text: "Remove", note: note("removes a download from the queue") },
  },
  core: {},
  extension: {},
};

/** A project folder with `sources`' English, the keep list, two terms and a French glossary. */
export const project = (sources: typeof english = english): string => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-i18n-"));
  folders.push(base);
  for (const pkg of PACKAGES) {
    fs.mkdirSync(localesOf(pkg, base), { recursive: true });
    fs.writeFileSync(path.join(localesOf(pkg, base), "en.source.json"), jsonText(sources[pkg]));
  }
  fs.mkdirSync(path.join(base, "i18n"), { recursive: true });
  fs.writeFileSync(
    path.join(base, "i18n", "keep.json"),
    jsonText(["Arroxy", "yt-dlp", "Firefox", "H.264", "AV1"]),
  );
  fs.writeFileSync(
    path.join(base, "i18n", "terms.json"),
    jsonText({ download: "To save a file from a site.", queue: "The list of downloads." }),
  );
  saveGlossary(base, "fr", { download: "téléchargement", queue: "file d'attente" });
  return base;
};

/** The items a prompt asks for: its last line is their JSON. */
export const itemsIn = (prompt: string): ReadonlyArray<Item> =>
  JSON.parse(prompt.split("\n").at(-1)!) as ReadonlyArray<Item>;

/** What a translator who prefixes "FR " and words a plural right says: a reply object for `items`. */
export const french = (items: ReadonlyArray<Item>): Record<string, string> =>
  Object.fromEntries(
    items.map((i) => [
      i.key,
      i.text.startsWith("{count, plural")
        ? "{count, plural, one {# vidéo} many {# vidéos} other {# vidéos}}"
        : `FR ${i.text}`,
    ]),
  );

/** What a model's answer may be: a reply object, raw text, or a throw. */
export type Answer = (items: ReadonlyArray<Item>, call: number, prompt: string) => unknown;

const textOf = (reply: unknown) => (typeof reply === "string" ? reply : JSON.stringify(reply));

/** A model answering with `answer`, which keeps the prompts it was asked, each token count 100 in and 10 out. */
export const fakeModel = (answer: Answer): Model & { prompts: Array<string> } => {
  const prompts: Array<string> = [];
  const model = async (prompt: string) => {
    prompts.push(prompt);
    const items = prompt.endsWith("]") ? itemsIn(prompt) : [];
    return {
      text: textOf(answer(items, prompts.length, prompt)),
      usage: { input: 100, output: 10 },
    };
  };
  return Object.assign(model, { prompts });
};

/** A fake `spawn` that plays both command lines: claude's JSON result, codex's last-message file. */
export const fakeSpawn = (
  answer: Answer,
): Spawn & { calls: Array<{ command: string; args: ReadonlyArray<string>; input: string }> } => {
  const calls: Array<{ command: string; args: ReadonlyArray<string>; input: string }> = [];
  const spawn: Spawn = async (command, args, o): Promise<Ran> => {
    calls.push({ command, args, input: o.input });
    const items = o.input.endsWith("]") ? itemsIn(o.input) : [];
    const reply = textOf(answer(items, calls.length, o.input));
    if (command === "claude")
      return {
        code: 0,
        stdout: JSON.stringify({
          result: reply,
          is_error: false,
          usage: { input_tokens: 100, output_tokens: 10 },
        }),
        stderr: "",
      };
    fs.writeFileSync(args[args.indexOf("--output-last-message") + 1]!, reply);
    return { code: 0, stdout: "", stderr: "" };
  };
  return Object.assign(spawn, { calls });
};
