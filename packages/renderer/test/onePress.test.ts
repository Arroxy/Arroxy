// The window's count of a person's presses (src/live/onePress.ts), from the
// clicks and keys a browser sends it: `detail` counts a double click's.
import { expect, it, vi } from "vitest";

const hears = new Map<string, (e: { detail: number; timeStamp: number }) => void>();
vi.stubGlobal("window", {
  addEventListener: (type: string, f: (e: { detail: number; timeStamp: number }) => void) =>
    hears.set(type, f),
});
vi.mock("../src/live/store.tsx", () => ({ useLiveStore: () => undefined }));
const { oncePressed } = await import("../src/live/onePress.ts");

it("a button that makes something makes one for a double click, and another for each separate press once the last is answered, however soon", async () => {
  let made = 0;
  const press = async (how: "click" | "keydown", detail: number, timeStamp: number) => {
    hears.get(how)!({ detail, timeStamp });
    await oncePressed(
      "make a copy",
      () => Promise.resolve(++made),
      () => true,
    );
    return made;
  };
  expect(await press("click", 1, 0)).toBe(1);
  expect(await press("click", 2, 200)).toBe(1);
  expect(await press("click", 1, 300)).toBe(2);
  expect(await press("keydown", 0, 400)).toBe(3);
  // A click the browser counts on from one long before, or one this window never saw.
  expect(await press("click", 2, 10_000)).toBe(4);
});
