// A keyboard shortcut as its keys, in the platform's order and names,
// always left to right as the keyboard reads.
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { type Keys, parts, platform } from "@/commands/keys";
import { cn } from "@/lib/utils";

/** The keys as one line of text, such as ⌘V on macOS and Ctrl+V elsewhere. */
export const keysText = (k: Keys) => parts(k).join(platform === "mac" ? "" : "+");

export function Shortcut({ keys, className }: { keys: Keys; className?: string }) {
  return (
    <KbdGroup dir="ltr" className={cn(className)}>
      {parts(keys).map((k) => (
        <Kbd key={k} className="border border-current/40 bg-transparent text-inherit">
          {k}
        </Kbd>
      ))}
    </KbdGroup>
  );
}
