// The player (screens/transcripts/room/player.ts) where its timing is a
// browser's to choose, on a video that stands in for the browser's own.

import { afterEach, expect, it, vi } from "vitest";
import type { useStoreNow } from "@/store";
import { Player } from "../src/screens/transcripts/room/player.ts";
import { startPlaying, stopPlaying } from "../src/screens/transcripts/room/playing.ts";
import type { OpenFile } from "../src/screens/transcripts/room/room.ts";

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
  removeAttribute = () => void (this.#src = null);
  remove() {}
}

// The renderer's own short paths, which only its build knows.
vi.mock("@/lib/shared", () => import("../src/lib/shared.ts"));
vi.mock("@/view/listChoices", () => import("../src/view/listChoices.ts"));
vi.mock("@/view/played", () => ({ notePlayed: () => {} }));
vi.mock("@/view/readLast", () => ({ readMoved: () => {} }));
vi.mock("@/store", () => ({}));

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

// The core is hand-written, modeled on file-serving.ts: a window has one file
// open, and a stop ends what it has of the file, or still waits for.
it("a lesson open in the details plays on as its course's part once the course is played", async () => {
  vi.stubGlobal("document", { createElement: () => new Video() });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("cancelAnimationFrame", () => {});
  let has: object | undefined;
  const core = {
    playFile: async () => {
      const ask = (has = {});
      await Promise.resolve();
      return has === ask ? { media: "/play/one" } : {};
    },
    stopFile: async () => void (has = undefined),
    leaveFile: async () => {},
  };
  const now = (() => core) as unknown as ReturnType<typeof useStoreNow>;
  const lesson = {
    of: { _tag: "found_file", id: "f_1" },
    item: { site: "folder", id: "f_1" },
    state: "present",
  } as OpenFile;
  try {
    startPlaying(now, lesson);
    const { player } = startPlaying(now, lesson, { site: "folder", id: "c_1" });
    await vi.waitFor(() => expect(player.video.getAttribute("src")).toBe("/play/one"));
    expect(has).toBeDefined();
  } finally {
    stopPlaying();
  }
});
