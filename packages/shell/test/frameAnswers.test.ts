import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AskedFrame, frameAnswers } from "../src/frameAnswers.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// A frame whose thread is busy: it answers each script only when the test
// frees it, with what its policy says, as `document.featurePolicy` gives it.
const policy = {
  "ch-ua-arch": ["*"],
  "ch-ua-model": ["https://b.test", "https://*.cdn.test"],
};
const busyFrame = (node: number, url: string, says: object = policy) => {
  const waiting: Array<() => void> = [];
  const asks: Array<string> = [];
  const frame: AskedFrame = {
    node,
    url,
    run: (script) => {
      asks.push(script);
      return new Promise((done) => waiting.push(() => done(says)));
    },
  };
  return { frame, asks, free: () => waiting.splice(0).forEach((f) => f()) };
};

const features = ["ch-ua-arch", "ch-ua-model", "ch-dpr"];
const names = (s: ReadonlySet<string> | undefined) => (s === undefined ? s : [...s].sort());

// A loaded machine: the frame's thread is free only after a request stopped
// waiting for it, as with a synchronous request, which no request tells apart.
it("a frame that answers only after a request stopped waiting has its answer kept for its later requests, each for its own destination, a wildcard's included, and is asked once", async () => {
  const answers = frameAnswers(features, 250);
  const { frame, asks, free } = busyFrame(7, "https://a.test/frame");
  const first = answers.enabled(frame, features, "https://a.test");
  await vi.advanceTimersByTimeAsync(250);
  free();
  const later = await Promise.all(
    ["https://a.test", "https://b.test", "https://img.cdn.test", "https://cdn.test"].map((to) =>
      answers.enabled(frame, features, to),
    ),
  );
  expect({ first: names(await first), later: later.map(names), asks: asks.length }).toEqual({
    first: undefined,
    later: [
      ["ch-ua-arch"],
      ["ch-ua-arch", "ch-ua-model"],
      ["ch-ua-arch", "ch-ua-model"],
      // A wildcard takes the hosts below its host, never the host itself.
      ["ch-ua-arch"],
    ],
    asks: 1,
  });
});

// The frame is asked as its document commits, so a request it sends once
// its thread was first free finds the answer however long that took.
it("a frame asked as its document commits has its answer ready for a request sent after its thread was first free, however late that was, and each next document's commit, at the same address too, replaces it", async () => {
  const answers = frameAnswers(features, 250);
  const { frame, free } = busyFrame(7, "https://a.test/frame");
  answers.committed(frame);
  await vi.advanceTimersByTimeAsync(1_000);
  free();
  const ready = await answers.enabled(frame, features, "https://a.test");
  // The same frame's next document, at the same address, enables nothing.
  const next = busyFrame(7, "https://a.test/frame", {});
  answers.committed(next.frame);
  next.free();
  expect({
    ready: names(ready),
    next: names(await answers.enabled(next.frame, features, "https://a.test")),
  }).toEqual({ ready: ["ch-ua-arch"], next: [] });
});
