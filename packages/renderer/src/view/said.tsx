// What a window says after something the user did, such as an add: the
// lines a toast or Explore's toolbar shows beneath its headline.
import { createContext } from "react";
import type { Toast } from "@/store";
import { type Unsaved, useLineText } from "./refused";
import { useText } from "@/i18n";

/**
 * Each reason the core gave (`useLineText`), first, with what it is
 * about, such as a link, beneath it, whole: a long one wraps anywhere
 * rather than being cut short, which would leave its end unreadable from
 * the keyboard.
 */
export function SaidLines({ lines }: { lines: NonNullable<Toast["lines"]> }) {
  const line = useLineText();
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((l, i) => (
        <li key={i} className="min-w-0">
          <bdi>{line(l)}</bdi>
          {l.about ? (
            <bdi dir="ltr" className="block font-mono text-xs break-all">
              {l.about}
            </bdi>
          ) : null}
        </li>
      ))}
    </ul>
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
    : t.actions?.length || t.lines?.length || t.undo
      ? 12000
      : 4000;

/**
 * Explore's toolbar claims the window's toasts while it is mounted (`true`)
 * and lets them go (`false`), so they never cover its page.
 */
export const ClaimToasts = createContext<(claimed: boolean) => void>(() => {});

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
