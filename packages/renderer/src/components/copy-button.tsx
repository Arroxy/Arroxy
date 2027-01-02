import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useStore } from "@/store";

/**
 * Copies `text` and says so. `label` names it for screen readers; a button
 * that says what it copies (`shown`) needs none.
 */
export function CopyButton({
  text,
  label,
  shown,
  size = "sm",
}: {
  text: string;
  label?: string;
  shown?: string;
  size?: "xs" | "sm";
}) {
  const s = useStore();
  const x = useText();
  return (
    <Button
      size={size}
      variant="outline"
      aria-label={label}
      onClick={() =>
        void (
          navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("No clipboard"))
        ).then(
          () => s.toast({ key: "agents.copied" }),
          () => s.toast({ key: "agents.notCopied" }),
        )
      }
    >
      <Copy aria-hidden />
      {shown ?? x.t("agents.copy")}
    </Button>
  );
}
