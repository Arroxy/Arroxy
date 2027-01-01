// How each open text was left, and each playlist's page of them: kept for the
// window's life, so that a trip to another page, another text or another tab
// finds it as it was.  Where a text's video stands is the core's to keep
// (playing.ts).
import { useEffect, useState } from "react";
import type { Explained } from "../ask/useExplain";
import type { Side } from "../ask/sides";

/** What a text, by its file's name (playing.ts, `nameOf`), or a playlist's page, by `list:` and its key, was left with; what nobody touched is absent. */
interface Left {
  /** The transcript picked, and the language its translation stands under it in. */
  readonly picked?: string | undefined;
  readonly into?: string | undefined;
  /** What was typed in its search. */
  readonly typed?: string | undefined;
  /** Whether anything stands beside it, and what. */
  readonly beside?: boolean | undefined;
  readonly side?: Side["id"] | undefined;
  readonly explained?: Explained | undefined;
  /** The question typed and not asked yet. */
  readonly question?: string | undefined;
  /** The row at the page's top, by when it begins, how far it was scrolled past in px, and whether the page went along with the video. */
  readonly place?:
    | { readonly at: number; readonly past: number; readonly follows: boolean }
    | undefined;
}
const all = new Map<string, Left>();
export const leftOf = (text: string): Left => all.get(text) ?? {};
export const leave = (text: string, to: Left): void =>
  void all.set(text, { ...leftOf(text), ...to });

/** `useState` of a part of it, which begins as it was left, else at `first`. */
export const useLeft = <K extends keyof Left>(text: string, key: K, first: Left[K]) => {
  const state = useState<Left[K]>(() => {
    const was = leftOf(text);
    return key in was ? was[key] : first;
  });
  const [now] = state;
  useEffect(() => leave(text, { [key]: now }), [text, key, now]);
  return state;
};
