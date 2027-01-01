// Why the core didn't save a write, and the other coded lines it gives
// (why it skipped something, what an add noticed), worded from the window's
// catalog, never from the core's English.

import { callFailureLines } from "@arroxy/client/live";
import { takesOf } from "@arroxy/client/text";
import { useText } from "../i18n";
import type { Coded, Line, Unsaved, UnsavedLines, Toast, WriteReport } from "@/store";
import { isSizeAsk } from "./size";

/** A refused call's problems; undefined for a call that failed otherwise, or a refusal that names none, such as `stale`. */
export const problemsOf = (e: unknown): UnsavedLines | undefined => {
  const problems = (callFailureLines(e) ?? []).filter((l) => l.kind === "problem");
  return problems.length > 0 ? problems : undefined;
};

/** Whether the core answered a failed call with a refusal, rather than its answer never coming. */
export const refusedBy = (e: unknown): boolean =>
  (callFailureLines(e) ?? []).some((l) => l.kind === "refusal");

/** A report's skip, as far as its line reads it. */
type Skipped = Coded & Pick<Line, "of" | "missing">;

// The file Find it didn't find, by its name alone: the person asked about that
// one file, and the path it was recorded at fills the line with folders.
const byName = (k: Skipped): Skipped => {
  if (k.code !== "not_located") return k;
  const params = k.params as { readonly path: string };
  return { ...k, params: { ...params, path: nameIn(params.path) } };
};

/** A refused write's skips. */
export const skipsOf = (skipped: ReadonlyArray<Skipped>): UnsavedLines =>
  skipped.map((k) => ({ ...byName(k), kind: "skip" as const }));

export type { Unsaved };

/** A write report, or an add's, as far as which of its items the core refused. */
export type Answered = {
  readonly results: ReadonlyArray<{
    readonly outcome: string;
    readonly skipped: ReadonlyArray<Skipped>;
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
    ? // Its own words end with that nothing was changed.
      u.lines.length === 1 && u.lines[0]!.code === "no_answer_through"
      ? { key: "toast.notSaved", heading: u.lines[0]! }
      : { key: "toast.notSaved", lines: u.lines }
    : { key: "action.notSaved", values: { reason: u.reason } };

/** What a write that took a proxy found reports, with its Undo; undefined for any other. */
export const routeThroughToast = (r: WriteReport): Omit<Toast, "id"> | undefined => {
  const n = r.results.flatMap((k) => k.notices).find((k) => k.code === "route_through");
  return (
    n && {
      key: "code.notice.route_through",
      heading: { kind: "notice", code: n.code, params: n.params, message: n.message },
      actions: n.actions,
    }
  );
};

/**
 * What a Remove or a Reset Arroxy reports of each second account of an AI
 * program that couldn't be signed out, which no screen shows anymore;
 * undefined where there is none.
 */
export const signInStaysToast = (r: WriteReport): Omit<Toast, "id"> | undefined => {
  const [first, ...more] = r.results
    .flatMap((k) => k.notices)
    .filter((n) => n.code === "sign_in_stays")
    .map(({ code, params, message }) => ({ kind: "notice", code, params, message }) as const);
  return first && { key: "code.notice.sign_in_stays", heading: first, lines: more };
};

/**
 * Find it's answer that left a file not found, as a toast: why, and the ways on
 * the core offers, a file of the same name among them; undefined for any other
 * answer.  What it did find is recorded all the same, so beside that it never
 * says Not saved.
 */
export const notFoundToast = (r: WriteReport | undefined): Omit<Toast, "id"> | undefined => {
  const [one, ...more] = r?.results ?? [];
  const lines = skipsOf(one?.skipped ?? []);
  if (more.length > 0 || lines.length === 0 || lines.some((l) => l.code !== "not_located"))
    return undefined;
  const actions = (one!.actions ?? []).filter(
    (a) => a.code === "use_this_file" || a.code === "pick_result_file",
  );
  return {
    key: one!.outcome === "refused" ? "toast.notSaved" : "toast.someNotFound",
    ...(lines.length === 1 ? { heading: lines[0]! } : { lines }),
    actions,
  };
};

const nameIn = (path: string) => path.split(/[\\/]/).at(-1)!;

/**
 * What to say once a file the person pointed at was taken that isn't as Arroxy
 * made it, an edited one or simply another: its name, and that of the file it
 * now stands for, which a download of several may have guessed wrong; undefined
 * where it is the very file, whose row says enough by showing it.
 */
export const otherFileToast = (r: WriteReport | undefined): Omit<Toast, "id"> | undefined => {
  const said = (r?.results ?? []).flatMap((k) => k.notices ?? []);
  const differs = said.find((n) => n.code === "file_differs");
  const taken = said.find(
    (n) => n.code === "file_relocated" && n.params?.["path"] === differs?.params?.["path"],
  );
  if (differs === undefined || taken === undefined) return undefined;
  const { path, from } = taken.params as { readonly path: string; readonly from: string };
  const [file, was] = [nameIn(path), nameIn(from)];
  return {
    key: "toast.usesFile",
    values: { file, was, renamed: file === was ? "no" : "yes" },
    lines: [{ ...differs, kind: "notice" }],
  };
};

// The lines of a call that failed rather than being refused: no session to
// the core, or the call failing in it (`callFailureLines`).
const failureKinds = new Set([
  "boot_failure",
  "handshake_refusal",
  "connect_failure",
  "call_failure",
]);

/**
 * Whether the core refused the write, rather than the call failing, as one
 * a lost connection kept from the core does: every write with coded lines
 * but those whose lines all say the call failed, so a refusal that names
 * no reason is still said.
 */
export const byCore = (u: Unsaved) =>
  "lines" in u && !(u.lines.length > 0 && u.lines.every((l) => failureKinds.has(l.kind)));

// Each coded line of `all` once: the same reason for another row differs
// only in which row it is about.
const linesOnce = (all: ReadonlyArray<Unsaved>) => {
  const seen = new Set<string>();
  return all
    .flatMap((u) => ("lines" in u ? u.lines : []))
    .filter((l) => {
      const said = JSON.stringify([l.kind, l.code, l.params]);
      return !seen.has(said) && seen.add(said);
    });
};

/**
 * The toasts for writes that weren't saved: those the core refused in one,
 * with each reason it gave once; those whose calls failed, such as writes a
 * lost connection kept from the core, in one of their own beside it, each
 * reason once, and any failure with no coded reason in another. None for
 * none. `each`: what one write is about; several refused downloads are
 * counted, and pastes, each of many links, aren't.
 */
export const unsavedToasts = (
  all: ReadonlyArray<Unsaved>,
  each: "download" | "paste",
): ReadonlyArray<Omit<Toast, "id">> => {
  const refused = all.filter(byCore);
  const failed = all.filter((u) => !byCore(u));
  const failedLines = linesOnce(failed);
  const reasons = [...new Set(failed.flatMap((u) => ("reason" in u ? [u.reason] : [])))];
  const failures = [
    ...(failedLines.length === 0 ? [] : [unsavedToast({ lines: failedLines })]),
    ...(reasons.length === 0 ? [] : [unsavedToast({ reason: reasons.join("; ") })]),
  ];
  if (refused.length === 0) return failures;
  const lines = linesOnce(refused);
  return [
    refused.length > 1 && each === "download"
      ? { key: "toast.notSavedMany", values: { count: refused.length }, lines }
      : unsavedToast({ lines }),
    ...failures,
  ];
};

/**
 * A line the core gave, in the window's words: its code's, a failed boot's
 * with its details (`x.line`), and for a problem in a field typed freely,
 * such as a path, the kind of value it takes. A field with a list of values
 * is a menu here, picked from the window's own words for them, so its
 * problem names none of the core's. A download given a profile that is
 * no longer there says to pick another, not that the download is gone.
 */
export function useLineText() {
  const x = useText();
  return (l: Line) => {
    if (l.kind === "skip" && l.missing?.["_tag"] === "profile" && l.of?.["_tag"] === "task")
      return x.t("toast.profileGone");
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
