// When a press in the toolbar's window or on the first page counts.

import { JSDOM } from "jsdom";
import { expect, it, onTestFinished, vi } from "vitest";
import { calmAsShown } from "../src/views/calm.ts";

it("no press counts in the half second after the page shows or its window comes to the front, and from then on each does, whatever has the focus", () => {
  const { window } = new JSDOM("<body><button>Download</button>", { pretendToBeVisual: true });
  vi.useFakeTimers();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  // As where the browser's own bar has the focus.
  window.document.hasFocus = () => false;
  const button = window.document.querySelector("button")!;
  let taken = 0;
  button.addEventListener("click", () => taken++);
  const press = () => {
    button.click();
    return taken;
  };
  calmAsShown();
  vi.advanceTimersByTime(400);
  expect(press()).toBe(0);
  vi.advanceTimersByTime(200);
  expect(press()).toBe(1);
  // A window that lay over it is gone, and the next press lands here.
  window.dispatchEvent(new window.Event("focus"));
  expect(press()).toBe(1);
  vi.advanceTimersByTime(600);
  // The press itself brings the focus back.
  window.dispatchEvent(new window.Event("pointerdown"));
  window.dispatchEvent(new window.Event("focus"));
  expect(press()).toBe(2);
});
