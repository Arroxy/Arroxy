// The player (screens/transcripts/room/player.ts) where its timing is a
// browser's to choose, on a video that stands in for the browser's own.

import { afterEach, expect, it, vi } from "vitest";
import { Player } from "../src/screens/transcripts/room/player.ts";

// Hand-written, modeled on HTMLMediaElement: a press takes effect at once, its
// event comes in a later task, and another file pauses it.
class Video extends EventTarget {
  paused = true;
  ended = false;
  currentTime = 0;
  className = "";
  #src: string | null = null;
  getAttribute = () => this.#src;
  set src(to: string) {
    this.#src = to;
  }
  load() {
    this.paused = true;
  }
  play = async () => void (this.paused = false);
  pause = () => void (this.paused = true);
}

afterEach(() => vi.unstubAllGlobals());

it("plays a file that comes right after Play is pressed, and not one whose Play was taken back", () => {
  vi.stubGlobal("document", { createElement: () => new Video() });
  const pressed = (times: number) => {
    const player = new Player();
    player.waits();
    for (let n = 0; n < times; n++) player.toggle();
    player.load("/play/one", undefined);
    return !player.video.paused;
  };
  expect(pressed(1)).toBe(true);
  expect(pressed(2)).toBe(false);
});
