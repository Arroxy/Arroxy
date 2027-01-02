// What a page of ours knows, as the background last told it, for its parts to
// read; a press goes to the background, which outlives every page.

import { useMemo, useSyncExternalStore } from "react";
import { unset } from "../background/settings.ts";
import type { Ask, Entry, Settings, Told } from "../kinds.ts";

let now: Told = {};
let list: ReadonlyArray<Entry> = [];
let send: (m: Ask) => void = () => {};
const hears = new Set<() => void>();

export const connect = (line: (m: Ask) => void): void => {
  send = line;
};
/** `list` with `more` of it, in the list's order: what is listed later mostly comes after all before. */
const withEntries = (
  list: ReadonlyArray<Entry>,
  more: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  const [end, first] = [list.at(-1), more[0]];
  if (!end || !first || end.position < first.position) return [...list, ...more];
  const by = new Map(list.map((e) => [e.id, e]));
  for (const e of more) by.set(e.id, e);
  return [...by.values()].toSorted((a, b) => a.position - b.position);
};
/** Takes what the background told; entries come a few hundred at a time. */
export const told = (all: Told, news: Told): void => {
  now = all;
  if (news.entries) list = withEntries(news.entries.fresh ? [] : list, news.entries.list);
  for (const f of hears) f();
};
export const ask = (m: Ask): void => send(m);
const on = (f: () => void) => {
  hears.add(f);
  return () => hears.delete(f);
};
/** One field of it; its caller draws again only as that field changes. */
export const useTold = <K extends keyof Told>(field: K): Told[K] =>
  useSyncExternalStore(on, () => now[field]);
export const useEntries = (): ReadonlyArray<Entry> => useSyncExternalStore(on, () => list);

/** The settings, as far as this page was told them: a frame in a site's page hears only those it uses. */
export const useSettings = (): Settings => {
  const told = useTold("settings");
  return useMemo(() => ({ ...unset, ...told }), [told]);
};
