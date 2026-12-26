// What a window says after an add: from the core's report, its refusal,
// or no answer at all.
import { AddReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { read } from "@arroxy/contract/decode";
import type { Action, AddPayload, Toast } from "@/store";
import { CallRefused } from "@arroxy/client/live";
import { unsavedBy } from "./refused";

type Skip = Read<typeof AddReport>["skipped"][number];

// Whether the add is Make a transcript's: of results, asking for nothing else.
const asksTranscript = (p: AddPayload) => {
  const asked = Object.keys(p.choices ?? {});
  return (
    p.inputs.every((i) => i._tag === "result") &&
    asked.length > 0 &&
    asked.every((k) => k === "extras.transcript" || k === "transcript.keep")
  );
};

/**
 * Sends an add through `call`, the core's `add`, and says what it did: the
 * tasks it made, the add, the links it skipped and `addToast`'s words for
 * its report.  A refusal added nothing, and its problems say why; anything
 * else, such as the connection closing after the call went out, leaves it
 * `unknown` whether the core stored the add.  Never rejects.
 */
export const sendAdd = async (
  call: (payload: AddPayload) => Promise<unknown>,
  payload: AddPayload,
  quiet: boolean,
  shown: ReadonlySet<string> = new Set(),
): Promise<{
  readonly ids: ReadonlyArray<string>;
  readonly add?: string;
  readonly skipped?: ReadonlyArray<Skip>;
  readonly said?: Omit<Toast, "id">;
  readonly unknown?: true;
}> => {
  try {
    const r = read(AddReport, await call(payload));
    const said = addToast(payload, r, quiet, shown);
    return {
      ids: r.tasks.map((x) => x.ref.id),
      ...(r.add ? { add: r.add.key } : {}),
      skipped: r.skipped,
      ...(said ? { said } : {}),
    };
  } catch (e) {
    // Only a refusal says the core stored nothing.
    const why = e instanceof CallRefused ? unsavedBy(e) : undefined;
    return why !== undefined && "lines" in why
      ? { ids: [], said: { key: "toast.notAdded", lines: why.lines } }
      : { ids: [], said: { key: "toast.addUnknown" }, unknown: true };
  }
};

/**
 * An add's confirmation, from the core's report: how many it added, and
 * whether they wait paused, as the core reports each one's state; each link
 * it skipped, with the core's reason; its notices, with their actions.
 * `quiet`: a look-up, whose caller shows what it made and the links
 * repeating one of them (a paste's rows), so nothing unless something else
 * was skipped or noticed; then how many links it left out, else how many
 * it looked up, which the caller keeps in sight, since it is the only
 * place a link left out shows.  `shown`: the skips the caller says itself,
 * such as `in_downloads` under its Download, which the toast leaves out; an
 * add that made nothing and has nothing else to say gets no toast.
 */
export const addToast = (
  p: AddPayload,
  r: Read<typeof AddReport>,
  quiet: boolean,
  shown: ReadonlySet<string> = new Set(),
): Omit<Toast, "id"> | undefined => {
  const told = r.skipped.filter((k) => !shown.has(k.code));
  const skipped = told.flatMap((k) => {
    if (quiet && k.code === "repeat") return [];
    const at = k.path?.[0] === "inputs" ? p.inputs[Number(k.path[1])] : undefined;
    const about = at?._tag === "link" ? at.url : at?._tag === "file" ? at.path : undefined;
    // A link the core doesn't download: its reason is the coded thing to show.
    const reason =
      k.code === "ignored_input"
        ? (k.params as { reason?: { code: string; params?: unknown } } | undefined)?.reason
        : undefined;
    return {
      ...(reason
        ? { kind: "ignored" as const, ...reason }
        : { kind: "skip" as const, code: k.code, params: k.params }),
      message: k.message ?? k.code,
      ...(about === undefined ? {} : { about }),
    };
  });
  const noticed = r.notices.map((n) => ({
    kind: "notice" as const,
    code: n.code,
    params: n.params,
    message: n.message,
  }));
  const lines = [...skipped, ...noticed];
  const actions = r.notices.flatMap((n) => n.actions) as ReadonlyArray<Action>;
  if (r.tasks.length === 0 && told.length < r.skipped.length && lines.length === 0)
    return undefined;
  const more = {
    ...(lines.length ? { lines } : {}),
    ...(actions.length ? { actions } : {}),
  };
  if (quiet && r.tasks.length === 0) return { key: "toast.notLookedUp", ...more };
  if (quiet)
    return skipped.length
      ? { key: "toast.leftOut", values: { count: skipped.length }, ...more }
      : lines.length
        ? { key: "toast.lookedUp", values: { count: r.tasks.length }, ...more }
        : undefined;
  if (r.tasks.length === 0) return { key: "toast.notAdded", ...more };
  const paused = r.tasks.every(
    (t) => (t.state as { wait?: { _tag?: string } }).wait?._tag === "paused",
  );
  return {
    key: paused
      ? "toast.addedPaused"
      : asksTranscript(p)
        ? "toast.makingTranscript"
        : "toast.added",
    values: { count: r.tasks.length },
    ...more,
  };
};

/** Whether an add's toast says only that it added something, which a list in sight shows by itself. */
export const onlyAdded = (t: Omit<Toast, "id">) =>
  (t.key === "toast.added" || t.key === "toast.addedPaused") && !t.lines && !t.actions;
