// Whether Arroxy may take the place of a download the browser had begun
// (ARCHITECTURE.md, Security): whether what a link gives Arroxy is that very
// file, and whether Arroxy has part of it, or all.  The record answers it
// (`TaskRecord.tookOver`), and the browser's own download goes by that answer
// alone.
//
// Callers can rely on:
// - **No answer is a no.**  A size the site didn't name, an ending nobody
//   knows, several things behind the link: the browser keeps its download.
// - **Size and ending, no more.**  They tell a page to sign in, or a program,
//   from the file; two files alike in both they can't tell apart.

import { isHarmless } from "@arroxy/engine/files";
import type { Offer } from "@arroxy/engine/values";

/** What the browser says of its file (contract `AddFacts.browserFile`). */
export interface BrowserFile {
  readonly size: number;
  readonly ending?: string;
}

const last = (ending: string) => ending.toLowerCase().split(".").at(-1)!;

/** Whether the offer is of that one file. */
const isIt = (its: BrowserFile, { list, formats: [f, ...others], file }: Offer): boolean => {
  const ending = file?.ending ?? f?.container;
  return (
    list === undefined &&
    others.length === 0 &&
    f?.size === its.size &&
    ending !== undefined &&
    // Of a name without one, only what can't be a program.
    (its.ending === undefined ? isHarmless(ending) : last(ending) === last(its.ending))
  );
};

/**
 * `served`: the size the site named as it began to send the file (engine,
 * `Progress.served`).  `made`: the bytes of the file the download ended with,
 * while that is there.
 */
export const tookOverOf = (
  its: BrowserFile,
  offer: Offer | undefined,
  { served, made }: { readonly served: number | undefined; readonly made: number | undefined },
): "same_file" | "has_part" | "whole" | undefined =>
  offer === undefined || !isIt(its, offer)
    ? undefined
    : made === its.size
      ? "whole"
      : served === its.size
        ? "has_part"
        : "same_file";
