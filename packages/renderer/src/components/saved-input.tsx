import { type ComponentProps, useEffect, useRef } from "react";
import { Input } from "@/components/ui/input";

/**
 * A field whose text `save` takes on Enter, which keeps it focused, and as
 * it is left with text not saved yet. It shows `shown`, and again whenever
 * that changes, as a save the core took or a Reset does, unless the person
 * is typing another. A text too long for it shows its end, such as a path's
 * file name. With each new `again` it shows it anew, as after a save the
 * person took back. It takes the focus, its text selected, with each new `focus`.
 */
export function SavedInput({
  shown,
  save,
  focus,
  again,
  ...props
}: Omit<ComponentProps<typeof Input>, "defaultValue" | "value"> & {
  shown: string;
  save: (typed: string) => void;
  focus?: object | undefined;
  again?: number | undefined;
}) {
  const field = useRef<HTMLInputElement>(null);
  const saved = useRef(shown);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const typing = document.activeElement === el && el.value !== saved.current;
    saved.current = shown;
    if (typing) return;
    if (el.value !== shown) el.value = shown;
    el.scrollLeft = el.scrollWidth;
  }, [shown, again]);
  useEffect(() => {
    if (focus === undefined) return;
    field.current?.focus();
    field.current?.select();
  }, [focus]);
  const send = (typed: string) => {
    saved.current = typed;
    save(typed);
  };
  return (
    <Input
      {...props}
      ref={field}
      defaultValue={shown}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) send(e.currentTarget.value);
      }}
      onBlur={(e) => {
        if (e.target.value !== saved.current) send(e.target.value);
      }}
    />
  );
}
