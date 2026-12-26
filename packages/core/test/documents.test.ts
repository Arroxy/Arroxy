// The document portal's answers, as the core reads them.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { ownPaths } from "../src/documents.ts";

// captured: xdg-desktop-portal 1.21.1, gdbus of GLib 2.88.0, Ubuntu 26.04,
// 2026-12-25: `gdbus call --session --dest org.freedesktop.portal.Documents
// --object-path /org/freedesktop/portal/documents --method
// org.freedesktop.portal.Documents.GetHostPaths "['e8c28a4c', …]"`, for folders
// of these names under /media/ann.
const captured = String.raw`({'e8c28a4c': b'/media/ann/FAT', '8fda435f': b'/media/ann/My Drive', 'e5fc4f82': b'/media/ann/\320\222\321\226\320\264\320\265\320\276', '912f0c3e': b"/media/ann/it's \"q\"", '27d6dad1': b'/media/ann/new\nline', '20f28f09': b"/media/ann/', 'ff': b'!etc", '55f83fde': b'/media/ann/back\\101'},)`;

it("each picked folder's own path is read whole from the portal's answer, whatever its name holds, and none from an answer that has none", async () => {
  const asked: Array<string> = [];
  const read = (said: string) =>
    Effect.runPromise(
      ownPaths(["e8c28a4c", "../x", "8fda435f"], (args) =>
        Effect.sync(() => (asked.push(args.at(-1)!), said)),
      ),
    );
  expect([...(await read(captured))]).toEqual([
    ["e8c28a4c", "/media/ann/FAT"],
    ["8fda435f", "/media/ann/My Drive"],
    ["e5fc4f82", "/media/ann/Відео"],
    ["912f0c3e", `/media/ann/it's "q"`],
    ["27d6dad1", "/media/ann/new\nline"],
    ["20f28f09", "/media/ann/', 'ff': b'!etc"],
    ["55f83fde", "/media/ann/back\\101"],
  ]);
  // Only names a document has are put into the question.
  expect(asked).toEqual(["['e8c28a4c', '8fda435f']"]);
  expect((await read("(@a{say} {},)")).size).toBe(0);
});
