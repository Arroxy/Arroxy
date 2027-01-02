// When a press in a frame of ours counts, by the frame itself (frame/press.ts)
// and by the page's script (page/layer.ts).  Only the browser makes a real
// press and moves a real window, so both are made up here, on a clock of the
// test's own.

import { JSDOM } from "jsdom";
import { expect, it, onTestFinished, vi } from "vitest";
import { watchPress } from "../src/frame/press.ts";
import { makeLayer } from "../src/page/layer.ts";

const pageOf = (body = "") => {
  const { window } = new JSDOM(`<!doctype html><body>${body}`, { pretendToBeVisual: true });
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  return window;
};

it("a press by the pointer counts only once the pointer has been on the button for a while, and one by the keys needs none", () => {
  const window = pageOf("<button>Download</button>");
  const el = window.document.querySelector("button")!;
  let sees: (all: ReadonlyArray<object>) => void = () => {};
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("MouseEvent", window.MouseEvent);
  vi.stubGlobal("IntersectionObserverEntry", class {});
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(f: typeof sees) {
        sees = f;
      }
      observe() {}
    },
  );
  const counts = watchPress(el);
  sees([{ intersectionRatio: 1 }]);
  /** A press as only the browser makes one. */
  const press = (detail: number) =>
    counts(
      Object.create(window.MouseEvent.prototype, {
        isTrusted: { value: true },
        detail: { value: detail },
      }) as Event,
    );
  vi.advanceTimersByTime(5000);
  el.dispatchEvent(new window.Event("pointerenter"));
  vi.advanceTimersByTime(100);
  expect([press(1), press(0)]).toEqual([false, true]);
  vi.advanceTimersByTime(1000);
  expect(press(1)).toBe(true);
});

it("a frame has not stood still where the browser's window was moved, or came to the front, a moment ago", () => {
  const { document, HTMLElement, Element } = pageOf().window;
  const open = new Set<Element>();
  const { matches } = Element.prototype;
  Element.prototype.matches = function (this: Element, s: string) {
    return s.includes(":popover-open") ? open.has(this) : matches.call(this, s);
  } as typeof matches;
  const all = document.querySelectorAll.bind(document);
  document.querySelectorAll = ((s: string) => all(s.includes(":modal") ? "none" : s)) as typeof all;
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    open.add(this);
  };
  const window = document.defaultView!;
  let front = true;
  document.hasFocus = () => front;
  const layer = makeLayer(document);
  const frame = layer.add("about:blank", false, undefined, () => {})!;
  document.elementFromPoint = () => document.querySelector("arroxy-layer");
  const waits = (ms: number) => vi.advanceTimersByTime(ms);
  waits(5000);
  expect(layer.still(frame)).toBe(true);
  for (const happens of [
    () => Object.assign(window, { screenX: 40 }),
    () => {
      front = false;
      layer.still(frame);
      front = true;
    },
  ]) {
    happens();
    expect(layer.still(frame)).toBe(false);
    waits(5000);
    expect(layer.still(frame)).toBe(true);
  }
  layer.end();
});
