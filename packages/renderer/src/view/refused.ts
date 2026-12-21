// Why the core didn't save a write, and the other coded lines it gives
// (why it skipped something, what an add noticed), worded from the window's
// catalog, never from the core's English.

import { callFailureLines } from "@arroxy/client/live";
import { takesOf } from "@arroxy/client/text";
import { useText } from "../i18n";
import type { Coded, Line, Unsaved, UnsavedLines, Toast } from "@/store";
import { isSizeAsk } from "./size";

/** A refused call's problems; undefined for a call that failed otherwise, or a refusal that names none, such as `stale`. */
export const problemsOf = (e: unknown): UnsavedLines | undefined => {
  const problems = (callFailureLines(e) ?? []).filter((l) => l.kind === "problem");
  return problems.length > 0 ? problems : undefined;
};

/** Whether the core answered a failed call with a refusal, rather than its answer never coming. */
export const refusedBy = (e: unknown): boolean =>
  (callFailureLines(e) ?? []).some((l) => l.kind === "refusal");

/** A refused write's skips. */
export const skipsOf = (skipped: ReadonlyArray<Coded>): UnsavedLines =>
  skipped.map((k) => ({ ...k, kind: "skip" as const }));

export type { Unsaved };

/** A write report, or an add's, as far as which of its items the core refused. */
export type Answered = {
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
 * `unsavedIn`, but a size the core asks the person to confirm
 * (`isSizeAsk`) is no refusal to tell, since the caller asks about
 * it: what else the answer refused, beside or without such an ask.
 */
export const unsavedBesideSize = (r: Answered | undefined): Unsaved | undefined =>
  unsavedIn({
    results: (r?.results ?? []).flatMap((k) => {
      const skipped = k.skipped.filter((s) => !isSizeAsk(s));
      return skipped.length === 0 && k.skipped.length > 0 ? [] : [{ ...k, skipped }];
    }),
  });

/**
 * Why a call that failed wasn't saved: its coded lines (`callFailureLines`),
 * a refusal's by the problems it names where it names some, since under the
 * window's own Not saved its kind says no more; else the message of a call
 * that failed otherwise, which no catalog codes.
 */
export const unsavedBy = (e: unknown): Unsaved => {
  const lines = callFailureLines(e);
  if (lines === undefined) return { reason: e instanceof Error ? e.message : String(e) };
  const named = lines.filter((l) => l.kind !== "refusal");
  return { lines: named.length > 0 ? named : lines };
};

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
  // Failures with no coded reason, such as one in the core that no refusal names, say their own.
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
 * A line the core gave, in the window's words: its code's, a failed boot's
 * with its details (`x.line`), and for a problem in a field typed freely,
 * such as a path, the kind of value it takes. A field with a list of values
 * is a menu here, picked from the window's own words for them, so its
 * problem names none of the core's.
 */
export function useLineText() {
  const x = useText();
  return (l: Line) => {
    const said = x.line(l);
    if (l.kind !== "problem") return said;
    const expected = takesOf(l).length > 0 ? undefined : x.takes(l.expected);
    return expected === undefined ? said : x.t("problem.takes", { problem: said, expected });
  };
}

// What the core says of the write itself, which shows at what it is about
// with no heading; any other line, such as a lost session's, says nothing
// of whether the write was saved, so Not saved says it.
const ofTheWrite = new Set(["problem", "refusal", "skip"]);

/**
 * Why a write wasn't saved on one line, in `t`'s words, each coded line as
 * `line` words it: the core's own reasons as they are, since they show at
 * what they are about; anything else after Not saved.
 */
export const unsavedText = (
  t: (key: string, values: { readonly reason: string }) => string,
  line: (l: Line) => string,
  u: Unsaved,
): string =>
  "lines" in u && u.lines.every((l) => ofTheWrite.has(l.kind))
    ? u.lines.map(line).join(" ")
    : t("action.notSaved", {
        reason: "lines" in u ? u.lines.map(line).join(" ") : u.reason,
      });

/** Why a write wasn't saved, in the window's words on one line, where a control holds a single line of text (`unsavedText`). */
export function useUnsavedText() {
  const x = useText();
  const line = useLineText();
  return (u: Unsaved) => unsavedText(x.t, line, u);
}
