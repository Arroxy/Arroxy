// The process tinyasr runs in (engine's program.ts): its C interface
// (include/tinyasr.h and tinylid.h at the pinned commit) through its
// WebAssembly file, on one thread.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { openWasm, serve, Unusable, unpacked, type Wasm } from "@arroxy/engine/program";

export type Job = { readonly files: { readonly [part: string]: string } } & (
  | { readonly hear: { readonly sound: string; readonly language: string; readonly from: number } }
  | { readonly guess: { readonly sound: string; readonly among: ReadonlyArray<string> } }
);
export type Told =
  | {
      readonly words: ReadonlyArray<{
        readonly text: string;
        readonly start: number;
        readonly end: number;
        readonly joins?: true;
      }>;
      readonly until: number;
      readonly length: number;
    }
  | { readonly guess: string; readonly sure: number };

const RATE = 16_000;
const STEP = 10 * RATE; // samples given at a time
// What the language is guessed from, once somebody speaks.
const ENOUGH = 60 * RATE;
const ERROR = 512;

// The sound's samples from a moment on, `most` at a time, as tinyasr wants them.
const samples = (w: Wasm, file: string, most: number) => {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch (e) {
    throw new Unusable("input", String(e));
  }
  const bytes = Buffer.alloc(most * 2);
  const room = w.room(most * 4);
  return {
    length: Math.floor(fstatSync(fd).size / 2),
    at: room.at,
    // How many it put at `at`: 0 at the sound's end.
    next: (from: number, count = most): number => {
      const n = readSync(fd, bytes, 0, count * 2, from * 2) >> 1;
      const to = w.view(room);
      for (let i = 0; i < n; i++) to.setFloat32(i * 4, bytes.readInt16LE(i * 2) / 32_768, true);
      return n;
    },
    close: () => closeSync(fd),
  };
};
const ms = (n: number) => Math.round((n / RATE) * 1000);

serve<Job, Told>(async (file, job, tell) => {
  const w = await openWasm(file, "tinyasr");
  const error = w.room(ERROR);
  const silence = w.put(unpacked(job.files["silence"]));
  if ("guess" in job) {
    const model = w.put(unpacked(job.files["guesser"]));
    const m = w.call("tinylid_load", model.at, model.size);
    if (m === 0 || w.call("tinylid_set_vad", m, silence.at, silence.size) !== 0)
      throw new Unusable("model", "the language guesser can't be read");
    const s = samples(w, job.guess.sound, ENOUGH);
    const among = w.text(job.guess.among.join(","));
    const language = w.room(32);
    const sure = w.room(4);
    const detect = (n: number) =>
      w.call("tinylid_detect", m, s.at, n, among.at, language.at, language.size, sure.at) === 1;
    for (let from = 0; from < Math.min(s.length, 600 * RATE); from += STEP) {
      if (!detect(s.next(from, STEP))) continue;
      // Heard again with what follows: this step may hold half a word.
      if (detect(s.next(from)))
        await tell({
          guess: w.read(language.at),
          sure: w.view(sure).getFloat32(0, true),
        });
      break;
    }
    return s.close();
  }
  const { sound, language, from } = job.hear;
  const model = w.put(unpacked(job.files["pack"]));
  const m = w.call("load", model.at, model.size, silence.at, silence.size, error.at, error.size);
  w.free(model);
  if (m === 0) throw new Unusable("model", w.read(error.at));
  const f = w.call("file_new", m, w.text(language).at, 0, error.at, error.size);
  if (f === 0) throw new Unusable("model", w.read(error.at));
  const s = samples(w, sound, STEP);
  const start = Math.round((from / 1000) * RATE);
  const length = ms(s.length);
  const drain = async () => {
    for (let piece; (piece = w.call("file_next", f)) !== 0;) {
      const words = JSON.parse(w.read(piece)) as ReadonlyArray<{
        readonly text: string;
        readonly start: number;
        readonly end: number;
        readonly join?: true;
      }>;
      await tell({
        words: words.map((x) => ({
          text: x.text,
          start: from + Math.round(x.start * 1000),
          end: from + Math.round(x.end * 1000),
          ...(x.join && { joins: true as const }),
        })),
        until: Math.min(from + Math.round(w.call("file_position", f) * 1000), length),
        length,
      });
    }
  };
  for (let at = start, n; (n = s.next(at)) > 0; at += n) {
    w.call("file_push", f, s.at, n);
    await drain();
    // Also where nobody speaks: how far it is, and that it is alive.
    const until = Math.min(from + Math.round(w.call("file_position", f) * 1000), length);
    await tell({ words: [], until, length });
  }
  w.call("file_finish", f);
  await drain();
  await tell({ words: [], until: length, length });
  s.close();
});
