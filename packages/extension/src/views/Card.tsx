// The short word after a press, in the page's corner or at the foot of a
// window of ours, with its ways on.

import { X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppMark } from "@/components/app-mark";
import type { Note, Way } from "../kinds.ts";
import { t, whyNot, why, type Key } from "../words.ts";
import { useFrame } from "./bits.tsx";
import { ask, useTold } from "./store.ts";

/** How long it stays when nobody is at it, from the last news in it on, while its page is seen. */
const STAYS_MS = 9000;
/** As long, for one that needs the person: they read it, and decide. */
const ASKS_MS = 30_000;
/** Whether the page it stands on is in front, as far as the browser says. */
const useSeen = (): boolean =>
  useSyncExternalStore(
    (changed) => {
      document.addEventListener("visibilitychange", changed);
      return () => document.removeEventListener("visibilitychange", changed);
    },
    () => document.visibilityState === "visible",
  );

const wordsOf = ({ says, params = {} }: Note): string => {
  const code = String(params["code"] ?? "");
  if (says === "no") return whyNot(code);
  return t(`note.${says}` as Key, {
    ...params,
    ...(says === "waits" || says === "person" || says === "failed"
      ? {
          why: why(code === "" ? undefined : code, String(params["site"] ?? ""), says === "failed"),
        }
      : {}),
  });
};
const labelOf = (w: Way): string => t(w.is === "folder" ? "row.folder" : `way.${w.is}`);

export function NoteBox({ note }: { note: Note }) {
  const [held, hold] = useState(false);
  const isSeen = useSeen();
  const title = note.params?.["title"];
  useEffect(() => {
    if (held || !isSeen || note.waits) return;
    const stays = note.says === "person" ? ASKS_MS : STAYS_MS;
    const end = setTimeout(() => ask({ is: "close" }), stays);
    return () => clearTimeout(end);
  }, [held, isSeen, note.id, note.says, note.waits, title]);
  return (
    <div
      key={note.id}
      role="status"
      aria-live="polite"
      onPointerEnter={() => hold(true)}
      onPointerLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
      className="flex items-start gap-3 rounded-lg bg-popover p-3 font-sans text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 dark:ring-foreground/20"
    >
      <AppMark className="mt-px size-4.5" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="wrap-anywhere">{wordsOf(note)}</p>
        {note.ways.length ? (
          <div className="flex flex-wrap gap-2">
            {note.ways.map((w, n) => (
              <button
                key={w.is}
                type="button"
                onClick={() => ask({ is: "way", of: note.id, way: n })}
                className="h-6 rounded-full border px-2.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40"
              >
                {labelOf(w)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t("way.close")}
        title={t("way.close")}
        className="grid size-6 shrink-0 place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40"
        onClick={() => ask({ is: "close" })}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
export function Card() {
  const note = useTold("note");
  const box = useRef<HTMLDivElement>(null);
  useFrame(box, 12);
  return (
    <div className="p-3">
      <div ref={box}>{note ? <NoteBox note={note} /> : null}</div>
    </div>
  );
}
