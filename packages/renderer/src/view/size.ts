// The size rule (ARCHITECTURE.md, Contract and handshake, "A write that takes a
// list past what the person saw needs their yes"): a write that
// takes a list's entries past what a person would start unseen, or an
// unknown number of them, lands only with the person's yes at its
// `sizeOk` slot. The core says when; a client only asks and fills.
import type { Action, Fill, WriteReport } from "@/store";
import { slotOf } from "./slots";

/** How many downloads a write would start or add paused, as the core counts them (contract `Size`). */
export type Size = Pick<NonNullable<Action["size"]>, "count" | "known" | "skipped" | "paused">;

/** Whether a write's skip is the core asking the person to confirm its size: an ask, no refusal. */
export const isSizeAsk = (k: { readonly code: string }) => k.code === "size_unconfirmed";

/** The size a write was skipped for, wanting the person's yes, if it was. */
export const sizeSkipped = (r: WriteReport | undefined): Size | undefined => {
  const k = r?.results.flatMap((x) => x.skipped).find(isSizeAsk);
  return k ? (k.params as Size) : undefined;
};

/**
 * The fill that gives an action the person's yes to the size they were
 * shown, where it opens a slot for one. The core takes the write only while
 * its size is still at most that, or at any size when what was shown had no
 * count; past it, it skips the write again with the size it found, which
 * the window then asks about.
 */
export const sizeYes = (a: Action, shown: Size): ReadonlyArray<Fill> => {
  const slot = slotOf(a, "sizeOk");
  return slot ? [{ at: slot.at, value: shown }] : [];
};
