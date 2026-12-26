// What a toast shows beneath its headline, its lines and its buttons, as
// the window's own toasts and the layer over Explore's page both draw them
// (App.tsx, src/toastLayer.tsx), so the two look alike. Plain words only:
// the window has already put them in the user's language.
import { Button } from "@/components/ui/button";

/**
 * The room the toast layer over Explore's page leaves around the stack, in
 * CSS pixels, on every side, so a toast's shadow isn't cut off: the window
 * sends the stack's own box grown by it, and the layer's page lays the
 * stack in by it.
 */
export const LAYER_PAD = 16;

/**
 * Each reason, with what it is about beneath it, whole: the downloads, by
 * their titles (`names`), or a link or a path (`about`), where a long one wraps
 * anywhere rather than being cut short, which would leave its end unreadable
 * from the keyboard.
 */
export function ToastLines({
  lines,
}: {
  lines: ReadonlyArray<{
    readonly text: string;
    readonly names?: string | undefined;
    readonly about?: string | undefined;
  }>;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((l, i) => (
        <li key={i} className="min-w-0">
          <bdi>{l.text}</bdi>
          {l.names ? <bdi className="block text-xs wrap-anywhere">{l.names}</bdi> : null}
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
 * A toast's buttons, at its end; `press` hears which, by its `id`.  Where
 * they would leave the words too little room, as one that names a path
 * does, they stand on a line of their own beneath (the Toaster's `content`
 * says how much), and a label too long for that line wraps rather than
 * being cut: which file Use this file names, its folder says.
 */
export function ToastButtonRow({
  buttons,
  press,
}: {
  buttons: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  press: (id: string) => void;
}) {
  return buttons.length ? (
    <span className="ms-auto flex max-w-full flex-wrap justify-end gap-1">
      {buttons.map((b) => (
        <Button
          key={b.id}
          size="xs"
          variant="outline"
          className="h-auto shrink py-[3px] text-start wrap-anywhere whitespace-normal"
          onClick={() => press(b.id)}
        >
          {b.label}
        </Button>
      ))}
    </span>
  ) : null;
}
