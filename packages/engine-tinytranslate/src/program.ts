// The process tinytranslate runs in (engine's program.ts): its C interface
// (include/tinytranslate.h at the pinned commit) through its WebAssembly
// file, on one thread.  Tells one translation for each text, in order, an
// empty one where it has none.

import { openWasm, serve, Unusable, unpacked } from "@arroxy/engine/program";

export interface Job {
  readonly files: { readonly [part: string]: string };
  readonly texts: ReadonlyArray<string>;
  readonly variant: number;
}
export interface Told {
  readonly text: string;
}

const VARIANT_SHIFT = 7;

serve<Job, Told>(async (file, job, tell) => {
  const w = await openWasm(file, "tinytranslate");
  const error = w.room(512);
  const core = w.put(unpacked(job.files["core"]));
  const c = w.call("core_load", core.at, core.size, error.at, error.size);
  w.free(core);
  if (c === 0) throw new Unusable("model", w.read(error.at));
  const packs = ["from", "from_in", "to", "to_out"].map((p) => w.put(unpacked(job.files[p])));
  const t = w.call("load", c, ...packs.flatMap((p) => [p.at, p.size]), error.at, error.size);
  for (const p of packs) w.free(p);
  if (t === 0) throw new Unusable("model", w.read(error.at));
  const control = job.variant << VARIANT_SHIFT;
  for (const text of job.texts) {
    if (text === "") {
      await tell({ text });
      continue;
    }
    const given = w.put(Buffer.from(text));
    const out = w.call("translate", t, given.at, given.size, 0, 0, control, 0);
    const translated = out === 0 ? "" : w.read(out);
    if (out !== 0) w.call("string_free", out);
    w.free(given);
    await tell({ text: translated.trim() });
  }
});
