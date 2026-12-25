// Limit speed… on several downloads, in the side pane (DESIGN.md, "A look or a
// decision opens in the side pane"): the speed typed, or none by No limit,
// goes into the action's `byteRate` slot. The downloads may each have a limit
// already, which the pane can't show as one, so an empty field sends nothing.
import { useState } from "react";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import type { Action } from "@/store";
import { useAct } from "@/view/action";
import { slotOf } from "@/view/slots";
import { numberTyped } from "@/view/value";

export function SpeedPane({ action, onClose }: { action: Action; onClose: () => void }) {
  const x = useText();
  const act = useAct();
  const slot = slotOf(action, "byteRate");
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const unit = x.t("settings.mbps");
  const n = numberTyped(typed, [unit, "MB/s"]);
  const rate = n.ok && n.value !== undefined ? Math.round(n.value * 1_000_000) : undefined;
  const refused = !n.ok || rate === 0;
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
          <Button type="submit" form="speed-pane" size="sm" disabled={sending || refused || !rate}>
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
          if (rate) void send(rate);
        }}
      >
        <Label htmlFor="speed-pane-limit">{x.t("details.speedLimit")}</Label>
        <span className="flex items-center gap-2">
          <Input
            id="speed-pane-limit"
            className="h-8 w-32"
            inputMode="decimal"
            autoFocus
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
