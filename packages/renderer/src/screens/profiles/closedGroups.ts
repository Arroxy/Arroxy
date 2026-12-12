// Which profile groups Profiles shows closed: a convenience of this window,
// kept across starts, never sent to the core, since closing a group decides
// nothing another client must agree with (ARCHITECTURE.md, Choices, profiles and settings, "Profile groups are records the core keeps").
import { useState } from "react";

const key = "arroxy.profiles.closed";

const read = (): ReadonlySet<string> => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((k) => typeof k === "string") : []);
  } catch {
    return new Set();
  }
};
const keep = (closed: ReadonlySet<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify([...closed]));
  } catch {
    // Not kept: every group opens next time.
  }
};

/** The keys of the groups shown closed, and a way to open or close one. */
export function useClosedGroups(): readonly [ReadonlySet<string>, (group: string) => void] {
  const [closed, setClosed] = useState(read);
  const toggle = (group: string) => {
    const next = new Set(closed);
    if (!next.delete(group)) next.add(group);
    keep(next);
    setClosed(next);
  };
  return [closed, toggle];
}
