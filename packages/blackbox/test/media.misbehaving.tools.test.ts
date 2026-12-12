// The real-tool journeys of media on a site that misbehaves: a tool that came corrupt,
// a connection that dropped, a range the site ignores, a file that changed between
// attempts.  `media.tools.shared.ts` holds what the media files share.

import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  act,
  addLink,
  begun,
  cache,
  call,
  download,
  ffprobe,
  freshDaemon,
  media,
  playable,
  requestsFor,
  resumedOnce,
  settled,
  site,
  split,
  throughProxy,
  until,
  useRealTools,
  PART,
  type Obj,
} from "./media.tools.shared.ts";

useRealTools();
// The file's own daemon sets every tool up as it starts: let it end first,
// or it fetches the corrupt build too and holds back the tests after it.
beforeAll(() =>
  Effect.runPromise(
    until({ _tag: "queue" }, (q) =>
      (q["tools"] as ReadonlyArray<Obj>).every((t) => t["state"] === "ready"),
    ),
  ),
);

describe("real tools, on a site that misbehaves", () => {
  it.live(
    "holds a download whose tool came corrupt for Try now, and finishes once the tool is whole",
    () =>
      Effect.gen(function* () {
        // Corrupt before the daemon starts, which sets yt-dlp up at once.
        const list = JSON.parse(fs.readFileSync(path.join(cache!, "manifest.json"), "utf8")) as Obj;
        const platforms = list["tools"]["yt-dlp"]["versions"][0]["platforms"] as Obj;
        const build = platforms[`${process.platform}-${process.arch}`] as Obj;
        const archive = new URL(build["url"]).pathname;
        const bytes = fs.readFileSync(path.join(cache!, path.basename(archive)));
        bytes[bytes.length >> 1]! ^= 0xff;
        site.misbehave(archive, { _tag: "change", bytes });
        yield* Effect.addFinalizer(() => Effect.sync(() => site.behave(archive)));
        // Every other tool as the file's daemon set it up, so only yt-dlp
        // is set up, from the corrupt archive, then again once it is whole.
        yield* freshDaemon(["ffmpeg", "gallery-dl", "bgutils"]);
        yield* throughProxy;
        const { manifest } = split("tool");
        const { task } = yield* addLink(manifest, { kind: "video" });
        const held = yield* until(
          task,
          (r) => r["state"]["wait"]?.["hold"]?.["code"] === "tool_retry",
        );
        expect(held["state"]["wait"]["hold"]["params"]).toEqual({ tool: "yt-dlp" });
        expect(held["actions"].map((a: Obj) => a["code"])).toContain("try_now");
        site.behave(archive);
        yield* act(task, "try_now");
        const { record, files } = yield* settled(task);
        expect(record["state"]["_tag"]).toBe("done");
        playable(files[0]!);
      }).pipe(Effect.scoped),
  );

  it.live("resumes a file whose connection dropped where it stopped", () =>
    Effect.gen(function* () {
      const { manifest, picture } = split("dropped");
      site.misbehave(picture, { _tag: "drop", at: PART });
      const { record, files } = yield* download(manifest, { kind: "video" });
      expect(record["state"]["_tag"]).toBe("done");
      playable(files[0]!);
      resumedOnce(picture);
    }),
  );

  it.live("starts a file over cleanly when the site ignores the range a resume asks for", () =>
    Effect.gen(function* () {
      const { manifest, picture } = split("ignored");
      site.misbehave(picture, { _tag: "ignore_range" });
      site.misbehave(picture, { _tag: "drop", at: PART });
      const { record, files } = yield* download(manifest, { kind: "video" });
      expect(record["state"]["_tag"]).toBe("done");
      playable(files[0]!);
      resumedOnce(picture);
    }),
  );

  it.live("never stitches a file that changed at its site between attempts to its old bytes", () =>
    Effect.gen(function* () {
      const { manifest, picture } = split("changed");
      site.misbehave(picture, { _tag: "stall", at: PART });
      const { task } = yield* addLink(manifest, { kind: "video" });
      yield* Effect.promise(() => site.reached(picture));
      yield* begun(task);
      site.misbehave(picture, {
        _tag: "change",
        bytes: new Uint8Array(fs.readFileSync(path.join(media, "split/next/picture.mp4"))),
      });
      yield* act(task, "pause");
      yield* call("wait", { ref: task });
      yield* act(task, "resume");
      const { record, files } = yield* settled(task);
      expect(record["state"]["_tag"]).toBe("done");
      playable(files[0]!);
      const picked = (ffprobe(files[0]!)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      expect([picked["width"], picked["height"]]).toEqual([256, 144]);
      // The last request took the changed file from its start.
      expect(requestsFor(picture).at(-1)).toBe(`GET ${picture}`);
    }),
  );
});
