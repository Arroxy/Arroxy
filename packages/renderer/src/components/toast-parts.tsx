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
 * Each reason, with what it is about, such as a link, beneath it, whole: a
 * long one wraps anywhere rather than being cut short, which would leave its
 * end unreadable from the keyboard.
 */
export function ToastLines({
  lines,
}: {
  lines: ReadonlyArray<{ readonly text: string; readonly about?: string | undefined }>;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((l, i) => (
        <li key={i} className="min-w-0">
          <bdi>{l.text}</bdi>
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

/** A toast's buttons, at its end; `press` hears which, by its `id`. */
export function ToastButtonRow({
  buttons,
  press,
}: {
  buttons: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  press: (id: string) => void;
}) {
  return buttons.length ? (
    <span className="ms-auto flex gap-1">
      {buttons.map((b) => (
        <Button key={b.id} size="xs" variant="outline" onClick={() => press(b.id)}>
          {b.label}
        </Button>
      ))}
    </span>
  ) : null;
}
