// What a window says after something the user did, such as an add: the
// lines a toast shows beneath its headline, and where its toasts show.
import { createContext } from "react";
import type { Toast } from "@/store";
import { type Unsaved, useLineText } from "./refused";
import { useText } from "@/i18n";
import { ToastLines } from "@/components/toast-parts";

/**
 * Each reason the core gave (`useLineText`), first, with what it is
 * about, such as a link, beneath it, as `ToastLines` lays them out.
 */
export function SaidLines({ lines }: { lines: NonNullable<Toast["lines"]> }) {
  const line = useLineText();
  const { homeShort } = useText().name;
  return (
    <ToastLines
      lines={lines.map((l) => ({
        text: line(l),
        names: l.names,
        about: l.about && homeShort(l.about),
      }))}
    />
  );
}

/**
 * How long a toast shows: until what it offers ends, when the core says
 * (`until`); else 4 s, or 12 s when it gives reasons or offers actions, so
 * they can be read.
 */
export const toastDuration = (t: Toast) =>
  t.until !== undefined
    ? Math.max(1000, Date.parse(t.until) - Date.now())
    : t.actions?.length || t.lines?.length || t.heading || t.undo || t.show || t.also
      ? 12000
      : 4000;

/**
 * Explore says whether its native page shows now (`true`) or not
 * (`false`): while it does, the window's toasts show in the layer the
 * desktop app lays over the page (`ExploreBridge`'s `toasts`), since the
 * window's own would lie beneath it.
 */
export const ToastPlace = createContext<(over: boolean) => void>(() => {});

/**
 * Why a write wasn't saved, under the control it is about, which names it
 * by `id` (`aria-describedby`); a screen reader hears it as it appears.
 */
export function UnsavedLine({ why, id }: { why: Unsaved; id?: string | undefined }) {
  const x = useText();
  return (
    <div
      id={id}
      role="alert"
      className="mt-1 basis-full text-xs text-destructive [overflow-wrap:anywhere]"
    >
      {"lines" in why ? (
        <>
          <span className="font-medium">{x.t("toast.notSaved")}</span>
          <SaidLines lines={why.lines} />
        </>
      ) : (
        x.t("action.notSaved", { reason: why.reason })
      )}
    </div>
  );
}
