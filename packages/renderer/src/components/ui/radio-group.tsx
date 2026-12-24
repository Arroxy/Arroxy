"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils";

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid w-full gap-3", className)}
      {...props}
    />
  );
}

function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(
        "group/radio-group-item peer relative flex aspect-square size-4 shrink-0 rounded-2xl border-2 border-field bg-transparent outline-none group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-4 items-center justify-center"
      >
        <span className="absolute top-1/2 start-1/2 size-2 -translate-x-1/2 rtl:translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground dark:size-2.5 forced-colors:bg-[CanvasText]!" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

/**
 * A whole card or cell as one radio, drawn by `render` (such as an outline
 * Button), for a choice that shows more than a label. Inside a RadioGroup,
 * which makes the group one Tab stop and moves the pick with the arrow keys.
 */
function RadioGroupCard(props: RadioPrimitive.Root.Props) {
  return <RadioPrimitive.Root data-slot="radio-group-card" {...props} />;
}

/**
 * One radio, drawn by its `children`, of a group whose radios sit apart, as
 * where each card holds one of two groups: `group` is the name they share, so
 * the browser makes them one Tab stop and moves the pick with the arrow keys,
 * as RadioGroup does only for radios inside it. `label`: the radio's own name.
 */
function RadioApart({
  group,
  label,
  checked,
  onPick,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"label">, "onChange"> & {
  group: string;
  label: string;
  checked: boolean;
  onPick: () => void;
}) {
  return (
    <label
      data-slot="radio-apart"
      className={cn(
        "relative block has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    >
      <input
        type="radio"
        name={group}
        checked={checked}
        onChange={onPick}
        aria-label={label}
        className="absolute inset-0 size-full cursor-default appearance-none rounded-[inherit] outline-none"
      />
      {children}
    </label>
  );
}

export { RadioApart, RadioGroup, RadioGroupItem, RadioGroupCard };
