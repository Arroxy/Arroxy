// Why the core didn't save a write, and the other coded lines it gives
// (why it skipped something, what an add noticed), worded from the window's
// catalog, never from the core's English.

import { CallRefused } from "@arroxy/client/live";
import { type Problem, takesOf } from "@arroxy/client/text";
import { useText } from "../i18n";
import type { Coded, Line, UnsavedLines, Toast } from "@/store";

/** A refused call's problems; undefined for a call that failed otherwise, or a refusal that names none, such as `stale`. */
export const problemsOf = (e: unknown): UnsavedLines | undefined => {
  const problems = e instanceof CallRefused ? e.refusal["problems"] : undefined;
  return Array.isArray(problems) && problems.length > 0
    ? (problems as Array<Problem>).map((k) => ({ ...k, kind: "problem" as const }))
    : undefined;
};

/** A refused write's skips. */
export const skipsOf = (skipped: ReadonlyArray<Coded>): UnsavedLines =>
  skipped.map((k) => ({ ...k, kind: "skip" as const }));

/**
 * Why a write wasn't saved: the core's coded reasons, or the message of a
 * call that failed otherwise, such as one cut off.
 */
export type Unsaved = { readonly lines: UnsavedLines } | { readonly reason: string };

/** A write report, or an add's, as far as which of its items the core refused. */
type Answered = {
  readonly results: ReadonlyArray<{
    readonly outcome: string;
    readonly skipped: ReadonlyArray<Coded>;
  }>;
};

/** Why an answer says some of its items weren't saved: every refused one's skips; undefined when the core saved them all. */
export const unsavedIn = (r: Answered | undefined): Unsaved | undefined => {
  const no = (r?.results ?? []).filter((k) => k.outcome === "refused");
  return no.length > 0 ? { lines: skipsOf(no.flatMap((k) => k.skipped)) } : undefined;
};

/**
 * Why a call that failed wasn't saved: a refusal's problems, or one coded
 * by its kind where it names none, such as `stale`; else the message of a
 * call that failed otherwise, such as one cut off.
 */
export const unsavedBy = (e: unknown): Unsaved =>
  e instanceof CallRefused
    ? {
        lines: problemsOf(e) ?? [
          { kind: "refusal", code: String(e.refusal["_tag"]), message: e.message },
        ],
      }
    : { reason: e instanceof Error ? e.message : String(e) };

/** Settles with why `write` wasn't saved, or undefined once it was. */
export const unsaved = (write: Promise<Answered | undefined>): Promise<Unsaved | undefined> =>
  write.then(unsavedIn, unsavedBy);

/** The toast that says why, where nothing on screen is about the write. */
export const unsavedToast = (u: Unsaved): Omit<Toast, "id"> =>
  "lines" in u
    ? { key: "toast.notSaved", lines: u.lines }
    : { key: "action.notSaved", values: { reason: u.reason } };

/**
 * The one toast for several writes that weren't saved: the one's own toast;
 * of several, how many, with each reason the core gave once; where none gave a
 * coded one, the reasons they failed for.
 */
export const unsavedToastAll = (all: ReadonlyArray<Unsaved>): Omit<Toast, "id"> => {
  if (all.length === 1) return unsavedToast(all[0]!);
  // The same reason for another row differs only in which row it is about.
  const seen = new Set<string>();
  const lines = all
    .flatMap((u) => ("lines" in u ? u.lines : []))
    .filter((l) => {
      const said = JSON.stringify([l.kind, l.code, l.params]);
      return !seen.has(said) && seen.add(said);
    });
  // Failures with no coded reason, such as a connection cut off, say their own.
  if (lines.length === 0) {
    const reasons = [...new Set(all.flatMap((u) => ("reason" in u ? [u.reason] : [])))];
    return unsavedToast({ reason: reasons.join("; ") });
  }
  return {
    key: "toast.notSavedMany",
    values: { count: all.length },
    ...(lines.length === 0 ? {} : { lines }),
  };
};

/**
 * A line the core gave, in the window's words: its code's, and for a
 * problem in a field typed freely, such as a path, the kind of value it
 * takes. A field with a list of values is a menu here, picked from the
 * window's own words for them, so its problem names none of the core's.
 */
export function useLineText() {
  const x = useText();
  return (l: Line) => {
    const said = x.code(l.kind, l);
    if (l.kind !== "problem") return said;
    const expected = takesOf(l).length > 0 ? undefined : x.takes(l.expected);
    return expected === undefined ? said : x.t("problem.takes", { problem: said, expected });
  };
}

/** Why a write wasn't saved, in the window's words on one line, where a control holds a single line of text. */
export function useUnsavedText() {
  const x = useText();
  const line = useLineText();
  return (u: Unsaved) =>
    "lines" in u ? u.lines.map(line).join(" ") : x.t("action.notSaved", { reason: u.reason });
}
