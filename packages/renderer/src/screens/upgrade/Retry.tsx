// The Try again under a pane's failed read.  After a click the button is gone
// while the read runs, so one that comes back for another failure takes the
// focus the click had.

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Retry({
  label,
  again,
  onRetry,
  className = "mx-4 mb-4",
}: {
  label: string;
  /** Whether this failure follows a Try again. */
  again: boolean;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn("w-fit", className)}
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the focus the click on the earlier Try again had
      autoFocus={again}
      onClick={onRetry}
    >
      {label}
    </Button>
  );
}
