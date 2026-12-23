import { cn } from "@/lib/utils";

/**
 * The mark of a value set in the layer shown, after its name or value:
 * named where nothing beside it says so in words.
 */
export function SetMark({ label, className }: { label?: string; className?: string }) {
  return (
    <span
      className={cn(
        "ms-1.5 inline-block size-1.5 shrink-0 rounded-full bg-primary align-middle",
        className,
      )}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}
