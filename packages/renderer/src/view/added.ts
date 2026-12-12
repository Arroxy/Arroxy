// What a window says after an add: from the core's report, its refusal,
// or no answer at all.
import { AddReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { read } from "@arroxy/contract/decode";
import type { Action, AddPayload, Toast } from "@/store";
import { unsavedBy } from "./refused";

/**
 * Sends an add through `call`, the core's `add`, and says what it did: the
 * tasks it made and `addToast`'s words for its report.  A refusal added
 * nothing, and its problems say why; anything else, such as the connection
 * closing after the call went out, leaves it unknown whether the core
 * stored the add.  Never rejects.
 */
export const sendAdd = async (
  call: (payload: AddPayload) => Promise<unknown>,
  payload: AddPayload,
  quiet: boolean,
): Promise<{ readonly ids: ReadonlyArray<string>; readonly said?: Omit<Toast, "id"> }> => {
  try {
    const r = read(AddReport, await call(payload));
    const said = addToast(payload, r, quiet);
    return { ids: r.tasks.map((x) => x.ref.id), ...(said ? { said } : {}) };
  } catch (e) {
    const why = unsavedBy(e);
    return {
      ids: [],
      said:
        "lines" in why ? { key: "toast.notAdded", lines: why.lines } : { key: "toast.addUnknown" },
    };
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
 * place a link left out shows.
 */
export const addToast = (
  p: AddPayload,
  r: Read<typeof AddReport>,
  quiet: boolean,
): Omit<Toast, "id"> | undefined => {
  const skipped = r.skipped.flatMap((k) => {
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
    key: paused ? "toast.addedPaused" : "toast.added",
    values: { count: r.tasks.length },
    ...more,
  };
};
