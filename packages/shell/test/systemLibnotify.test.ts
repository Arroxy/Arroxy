// Which libnotify the AppImage's notifications use (systemLibnotify.ts).
// The system's files and the loader are hand-written, modeled on Ubuntu's
// and Fedora's library folders and on Node's `process.dlopen`, which
// refuses a library that registers no addon after loading it.

import { expect, it } from "vitest";
import { type Here, preferSystemLibnotify } from "../src/systemLibnotify.ts";

// A system whose libnotify links are `files` (each to its `.4.0.0`), whose
// loader keeps a library loaded unless `drops`, and refuses it as no addon.
const system = (o: { arch?: string; files: ReadonlyArray<string>; drops?: boolean }) => {
  const loaded: Array<string> = [];
  const here: Here = {
    arch: o.arch ?? "x64",
    exists: (file) => o.files.includes(file),
    dlopen: (file) => {
      if (o.drops !== true) loaded.push(`${file}.0.0`);
      throw new Error(`Module did not self-register: '${file}'.`);
    },
    maps: () => loaded.map((f) => `7f00-7f10 r-xp 00000000 08:02 1210516 ${f}`).join("\n"),
    realpath: (file) => `${file}.0.0`,
  };
  return { here, loaded };
};

it("in an x64 AppImage, loads the system's libnotify from its library folder, never throwing, and says it did only if it stayed loaded", () => {
  const ubuntu = system({
    files: ["/usr/lib/x86_64-linux-gnu/libnotify.so.4", "/usr/lib/libnotify.so.4"],
  });
  expect(preferSystemLibnotify(ubuntu.here)).toBe("/usr/lib/x86_64-linux-gnu/libnotify.so.4");
  expect(ubuntu.loaded).toEqual(["/usr/lib/x86_64-linux-gnu/libnotify.so.4.0.0"]);

  // An arm64 AppImage bundles none, so the system's loads as Electron asks.
  const arm = system({ arch: "arm64", files: ["/usr/lib/aarch64-linux-gnu/libnotify.so.4"] });
  expect(preferSystemLibnotify(arm.here)).toBeUndefined();
  expect(arm.loaded).toEqual([]);

  const fedora = system({ files: ["/usr/lib64/libnotify.so.4"] });
  expect(preferSystemLibnotify(fedora.here)).toBe("/usr/lib64/libnotify.so.4");

  const none = system({ files: [] });
  expect(preferSystemLibnotify(none.here)).toBeUndefined();
  expect(none.loaded).toEqual([]);

  const dropped = system({ files: ["/usr/lib/x86_64-linux-gnu/libnotify.so.4"], drops: true });
  expect(preferSystemLibnotify(dropped.here)).toBeUndefined();
});
