// The checkbox of a question that may stop asking (view/asking.ts): its words,
// and where the question is turned back on. The question that shows it keeps
// the tick, and only when the person goes ahead.
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";

export function DontAskAgain({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const x = useText();
  return (
    <Label row className="cursor-pointer items-start">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(c) => onChange(c)} />
      <span>
        {x.t("confirm.never")}
        <span className="block text-xs text-muted-foreground">{x.t("confirm.neverHint")}</span>
      </span>
    </Label>
  );
}
