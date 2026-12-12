import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openFile, type Opener } from "@arroxy/os/opening";
import {
  AudioContainer,
  DocumentsContainer,
  ImagesContainer,
  SubtitleFormat,
  VideoContainer,
} from "@arroxy/contract/values";

let folder = "";
beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-open-kinds-")));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

// Every kind a person can pick in the contract, and the extras the core names:
// whatever Arroxy delivers to a person opens in its app.
it.each(
  [VideoContainer, AudioContainer, ImagesContainer, DocumentsContainer, SubtitleFormat]
    .flatMap((e) => [...e.strict.literals])
    .filter((c) => c !== "auto")
    .map((c) => `clip.${c}`)
    .concat(["talk.en.srt", "clip.jpg", "clip.webp", "clip.description.txt"]),
)("a delivered %s opens in its app", async (name) => {
  const started: Array<string> = [];
  const to: Opener = {
    start: (t) => (started.push(t), Promise.resolve()),
    reveal: () => Promise.resolve(),
  };
  const f = path.join(folder, name);
  fs.writeFileSync(f, "");
  expect(await openFile(f, to)).toBe("opened");
  expect(started).toEqual([f]);
});
