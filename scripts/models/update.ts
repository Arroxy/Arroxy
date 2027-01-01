// The signed list's `models` (packages/manifest/src/manifest.ts, `ListedModel`):
// which files each language takes, as the engines' build pins them
// (scripts/engines/pins.json), and how well each language does, by the authors'
// own published measurements (measured.json).  It publishes nothing: `list`
// makes the folder publish.ts's `publish` takes with the change `models`, for a
// person to read and say yes to.  The workflow that signs lists
// (scripts/tools/update.ts, `changeAsked`) can't be asked for that change yet.
// `programs` makes such a folder for what runs the models, each a tool of the
// list, one build for every platform; its change is `tool`, with `again`.
//
//   node scripts/models/update.ts measure --speech <page.html> --translation <page.html> --day <yyyy-mm-dd>
//   node scripts/models/update.ts list --served <manifest.json> --files <folder> --out <folder>
//   node scripts/models/update.ts programs --served <manifest.json> --engines <folder> --out <folder>
//
// `measure` reads the two benchmark pages, benchmark.html of each author's
// repository at the pinned commit, saved by hand, and writes measured.json.
// `list` takes the list the hosts serve, puts these models in it and writes it
// unsigned to `--out`, beside each model file under the name the list gives it;
// `--files` is the `models` folder scripts/engines/build.ts made, `--engines`
// the folder it made it in.
//
// A mark: `good` up to 14 words wrong in 100, `weak` from 15, as
// the contract words them (texts.ts, `ModelMark`).  No page counts wrong words of
// a translation, so a translator's mark is the page's own judge, 0 to 100, for
// English into that language: weak below `JUDGED_GOOD`, set where Japanese falls,
// which people reading our own trial found not good enough.  A language nobody
// measured is weak, with no number: Arroxy promises nothing for it.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import type { Engines } from "../engines/build.ts";
import {
  decodeList,
  encodeList,
  type ListedModel,
  type Manifest,
  type ModelFile,
  modelFileName,
  type ModelNeeds,
  platforms,
} from "../../packages/manifest/src/manifest.ts";

const WRONG_GOOD = 14;
const JUDGED_GOOD = 70;

export interface Measured {
  readonly by: string; // whose measurement, and when, as a person reads it
  readonly scores: { readonly [language: string]: number };
}
export interface Pin {
  readonly needs: ModelNeeds;
  readonly models: { readonly [file: string]: ModelFile };
}

// The pages' codes for languages the engines' lists name otherwise.
const NAMED: { readonly [code: string]: string } = { nb: "no", kmr: "ku" };

/** Words wrong in 100 by language, of tinyasr on FLEURS, from its author's benchmark page. */
export const speechScores = (page: string): Measured["scores"] => {
  const table = page.slice(page.indexOf('<table id="bench-table"'));
  const scores: Record<string, number> = {};
  let code: string | undefined;
  for (const [, row = ""] of table.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)) {
    code = /<div class="lang-code">([\w-]+)<\/div>/.exec(row)?.[1] ?? code;
    // tinyasr's is the first column with a score.
    const wrong = /<td class="num[^>]*data-wer="([\d.]+)"/.exec(row)?.[1];
    if (code === undefined || wrong === undefined || !row.includes("btag-fleurs")) continue;
    scores[NAMED[code] ?? code] ??= Number(wrong);
  }
  return scores;
};
/** The judge's score of 100 by language translated into from English, from tinytranslate's page; into English, the mean. */
export const translationScores = (page: string): Measured["scores"] => {
  const json = /const report = (\{.*\});?\s*$/m.exec(page)?.[1];
  if (json === undefined) throw new Error("the translation page holds no report");
  const cells = JSON.parse(json).models.tiny.panels.judge_flores.cells as {
    readonly [pair: string]: readonly [number, number];
  };
  const scores: Record<string, number> = {};
  const intoEnglish: Array<number> = [];
  for (const [pair, [score]] of Object.entries(cells)) {
    const [from = "", to = ""] = pair.split("-");
    if (from === "en") scores[to] = score;
    if (to === "en") intoEnglish.push(score);
  }
  scores["en"] = Math.round(intoEnglish.reduce((a, b) => a + b, 0) / intoEnglish.length);
  return scores;
};

const about = {
  tinyasr: { does: "speech", use: "hear", licence: "Apache-2.0 AND MIT" },
  tinytranslate: { does: "translation", use: "to", licence: "Apache-2.0" },
} as const;

/** A model as the list names it. */
export const listed = (id: keyof typeof about, pin: Pin, measured: Measured): ListedModel => {
  const { does, use, licence } = about[id];
  const names = new Map(
    Object.entries(pin.models).map(([name, f]) => [name, modelFileName(name, f.sha256)]),
  );
  const needs = Object.fromEntries(
    Object.entries(pin.needs).map(([u, by]) => [
      u,
      Object.fromEntries(
        Object.entries(by).map(([language, parts]) => [
          language,
          Object.fromEntries(
            Object.entries(parts).map(([part, name]) => {
              const file = names.get(name);
              if (file === undefined) throw new Error(`${id} pins no ${name}`);
              return [part, file];
            }),
          ),
        ]),
      ),
    ]),
  );
  const all = Object.keys(pin.needs[use]!);
  const strays = Object.keys(measured.scores).filter((l) => !all.includes(l));
  if (strays.length > 0) throw new Error(`${id} has no files for ${strays.join(", ")}`);
  return {
    does,
    name: id,
    by: "Telegram",
    licence,
    measured: measured.by,
    marks: Object.fromEntries(
      all.flatMap((language) => {
        const score = measured.scores[language];
        // Another script or region of a language that is there is that language's.
        const plain = language.split("-")[0]!;
        if (score === undefined && plain !== language && all.includes(plain)) return [];
        if (score === undefined) return [[language, { mark: "weak" }]];
        if (does === "translation")
          return [[language, { mark: score >= JUDGED_GOOD ? "good" : "weak" }]];
        const wrong = Math.round(score);
        return [[language, { mark: wrong <= WRONG_GOOD ? "good" : "weak", wrong }]];
      }),
    ),
    needs,
    files: Object.fromEntries(Object.entries(pin.models).map(([name, f]) => [names.get(name)!, f])),
  };
};

const at = (file: string) => path.join(import.meta.dirname, file);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
/** Every model, from the engines' pins and measured.json. */
export const everyModel = (): NonNullable<Manifest["models"]> => {
  const [pins, measured] = [read(at("../engines/pins.json")), read(at("measured.json"))];
  return Object.fromEntries(
    (Object.keys(about) as ReadonlyArray<keyof typeof about>).map((id) => [
      id,
      listed(id, pins[id], measured[id]),
    ]),
  );
};

// The oldest Arroxy that runs these programs, its own pre-releases among them,
// which meet no condition that names their release (`Gated`).  An older one is
// told of none, or its tools would show one it has no use for.
const RUNS = { core: "1.4.99" };
/** `list` with the programs `engines` built, in the place of any it named before. */
export const withPrograms = (list: Manifest, engines: Engines): Manifest => ({
  ...list,
  tools: {
    ...list.tools,
    ...Object.fromEntries(
      Object.entries(engines).map(([tool, { version, licence, program, source }]) => {
        const hosted = ({ archive, sha256, size }: typeof source) => ({
          url: `${list.hosts[0]}/${archive}`,
          sha256,
          size,
        });
        const build = { ...hosted(program), files: program.files };
        const of = Object.fromEntries(platforms.map((p) => [p, build]));
        const made = { version, platforms: of, source: hosted(source), if: RUNS };
        return [tool, { versions: [], gated: [made], licence }];
      }),
    ),
  },
});

const servedAt = (file: string): Manifest => {
  const served = decodeList(fs.readFileSync(file));
  if (served._tag === "bad") throw new Error(`the served list is ${served.why}`);
  return served.list;
};
const copyChecked = (from: string, to: string, sha256: string) => {
  const has = createHash("sha256").update(fs.readFileSync(from)).digest("hex");
  if (has !== sha256) throw new Error(`${from} isn't the pinned file`);
  fs.copyFileSync(from, to);
};
// The list to serve after `list`, with what changed in it.
const writeNext = (folder: string, list: Manifest) => {
  const sequence = Math.max(Math.floor(Date.now() / 1000), list.sequence + 1);
  fs.writeFileSync(path.join(folder, "manifest.json"), encodeList({ ...list, sequence }));
};

const main = () => {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      speech: { type: "string" },
      translation: { type: "string" },
      day: { type: "string" },
      served: { type: "string" },
      files: { type: "string" },
      engines: { type: "string" },
      out: { type: "string" },
    },
  });
  if (positionals[0] === "measure" && o.speech && o.translation && o.day) {
    const text = (f: string) => fs.readFileSync(f, "utf8");
    const measured = {
      tinyasr: {
        by: `FLEURS, by its author, ${o.day}`,
        scores: speechScores(text(o.speech)),
      },
      tinytranslate: {
        by: `FLORES-200, by its author, ${o.day}`,
        scores: translationScores(text(o.translation)),
      },
    } satisfies { readonly [id in keyof typeof about]: Measured };
    fs.writeFileSync(at("measured.json"), `${JSON.stringify(measured, null, 2)}\n`);
  } else if (positionals[0] === "programs" && o.served && o.engines && o.out) {
    const list = servedAt(o.served);
    const engines = read(path.resolve(o.engines, "engines.json")) as Engines;
    fs.mkdirSync(o.out, { recursive: true });
    for (const { program, source } of Object.values(engines))
      for (const f of [program, source])
        copyChecked(path.join(o.engines, f.archive), path.join(o.out, f.archive), f.sha256);
    writeNext(o.out, withPrograms(list, engines));
    console.log(`${Object.keys(engines).join(" and ")}, unpublished, in ${o.out}`);
    return;
  } else if (positionals[0] === "list" && o.served && o.files && o.out) {
    const list = servedAt(o.served);
    const models = everyModel();
    fs.mkdirSync(o.out, { recursive: true });
    const pins = read(at("../engines/pins.json")) as { readonly [id: string]: Pin };
    let bytes = 0;
    for (const id of Object.keys(models))
      for (const [name, f] of Object.entries(pins[id]!.models)) {
        copyChecked(
          path.join(o.files, id, name),
          path.join(o.out, modelFileName(name, f.sha256)),
          f.sha256,
        );
        bytes += f.size;
      }
    writeNext(o.out, { ...list, models });
    console.log(`${Math.round(bytes / 1e6)} MB of files for each host, unpublished, in ${o.out}`);
  } else {
    console.error(
      "usage: node scripts/models/update.ts measure|list|programs …, as its first lines say",
    );
    process.exit(64);
  }
  for (const [id, m] of Object.entries(everyModel())) {
    const of = (mark: string) =>
      Object.entries(m.marks).flatMap(([l, x]) =>
        x.mark === mark ? [x.wrong === undefined || mark === "good" ? l : `${l} ${x.wrong}`] : [],
      );
    console.log(`${id}: ${of("good").length} good; weak: ${of("weak").join(", ")}`);
  }
};
if (import.meta.main) main();
