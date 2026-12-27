// Limit speed… on several downloads, or on one whose details ask a question, in
// the side pane (DESIGN.md, "A look or a decision opens in the side pane"): the
// speed typed, or none by No limit, goes into the action's `byteRate` slot. The
// field starts at one download's own limit, and emptying it takes that off;
// several may each have one, which the pane can't show as one, so there an
// empty field sends nothing.
import { useEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { type Action, useNamedTasks } from "@/store";
import { oneOf, useAct } from "@/view/action";
import { slotOf } from "@/view/slots";
import { numberTyped } from "@/view/value";

export function SpeedPane({
  action,
  shown,
  onClose,
}: {
  action: Action;
  /** Whether nothing covers the pane, so its field can take the focus. */
  shown: boolean;
  onClose: () => void;
}) {
  const x = useText();
  const act = useAct();
  const slot = slotOf(action, "byteRate");
  const one = oneOf(action);
  const own = useNamedTasks({ ids: one === undefined ? [] : [one] }).tasks[0]?.spec.speedLimit;
  // Its own limit until something is typed, as it may be read only after the pane opens.
  const [changed, setTyped] = useState<string>();
  const typed = changed ?? (own === undefined ? "" : String(own / 1_000_000));
  const [sending, setSending] = useState(false);
  // Not `autoFocus`: before the pane shows the field takes no focus, and the menu it was opened
  // from would give it back to the row.
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!shown) return;
    field.current?.focus();
  }, [shown]);
  // The whole of it, so what is typed takes its place.
  const untouched = changed === undefined;
  useEffect(() => {
    if (shown && untouched) field.current?.select();
  }, [shown, untouched, own]);
  const unit = x.t("settings.mbps");
  const n = numberTyped(typed, [unit, "MB/s"]);
  const rate = n.ok && n.value !== undefined ? Math.round(n.value * 1_000_000) : undefined;
  const refused = !n.ok || rate === 0;
  const value = n.ok && n.value === undefined && own !== undefined ? null : rate || undefined;
  const send = async (value: number | null) => {
    if (slot === undefined || sending) return;
    setSending(true);
    const sent = await act(action, [{ at: slot.at, value }]).finally(() => setSending(false));
    if (sent !== undefined) onClose();
  };
  return (
    <Pane
      title={x.t("speedPane.label")}
      context={
        <span className="truncate">
          {x.t("speedPane.reach", { count: action.reach?.count ?? 1 })}
        </span>
      }
      closeLabel={x.t("speedPane.close")}
      onClose={onClose}
      actions={
        <>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => void send(null)}>
            {x.t("speedPane.none")}
          </Button>
          <Button
            type="submit"
            form="speed-pane"
            size="sm"
            disabled={sending || refused || value === undefined}
          >
            {x.t("speedPane.apply")}
          </Button>
        </>
      }
    >
      <form
        id="speed-pane"
        className="flex flex-col gap-2 p-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (value !== undefined) void send(value);
        }}
      >
        <Label htmlFor="speed-pane-limit">{x.t("details.speedLimit")}</Label>
        <span className="flex items-center gap-2">
          <Input
            id="speed-pane-limit"
            className="h-8 w-32"
            inputMode="decimal"
            ref={field}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-invalid={refused || undefined}
            aria-describedby={refused ? "speed-pane-refused" : "speed-pane-caption"}
          />
          {unit}
        </span>
        {refused ? (
          <span id="speed-pane-refused" className="text-xs text-destructive">
            {x.t("settings.notANumber")}
          </span>
        ) : (
          <span id="speed-pane-caption" className="text-xs text-muted-foreground">
            {x.t("speedPane.caption")}
          </span>
        )}
      </form>
    </Pane>
  );
}
