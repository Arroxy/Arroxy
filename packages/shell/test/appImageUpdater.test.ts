// An AppImage's update on its files: what stands at the app's path at each
// way it can go.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { clearBeside, placeBeside, takePlace } from "../src/appImageUpdater.ts";

// The app at `name` in a folder of its own, and the update in another.
const update = (name: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-appimage-update-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, "apps", name);
  const file = path.join(dir, "Arroxy-linux-x64.AppImage");
  fs.mkdirSync(path.dirname(app));
  fs.writeFileSync(app, "old");
  // Executable, as electron-updater leaves it.
  fs.writeFileSync(file, "new", { mode: 0o755 });
  return {
    app,
    file,
    // Each file and folder beside the app, a file with what it holds.
    apps: () =>
      Object.fromEntries(
        fs
          .readdirSync(path.dirname(app), { withFileTypes: true })
          .map((e) => [
            e.name,
            e.isFile() ? fs.readFileSync(path.join(path.dirname(app), e.name), "utf8") : "folder",
          ]),
      ),
  };
};

// As a link to another drive ends.
const elsewhere = () =>
  Promise.reject(
    Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" }),
  );

it("an AppImage's update that can't be put on the app's drive fails before anything is replaced, naming the app's file: the old app stays whole, and nothing of the new one", async () => {
  const u = update("Arroxy-linux-x64.AppImage");
  // A folder where the file should be: the copy opens, then its read fails.
  fs.rmSync(u.file);
  fs.mkdirSync(u.file);
  await expect(placeBeside(u.file, u.app, elsewhere)).rejects.toMatchObject({
    code: "EISDIR",
    path: u.app,
  });
  expect(u.apps()).toEqual({ "Arroxy-linux-x64.AppImage": "old" });
});

it.each([
  ["on its cache's drive", undefined],
  ["on another drive", elsewhere],
])(
  "an AppImage's update stands whole beside an app %s until it takes its place, under the name the user gave it, or the new one's where that held a version; one never installed is cleared",
  async (_where, link) => {
    const same = update("Arroxy-linux-x64.AppImage");
    const placed = await placeBeside(same.file, same.app, link);
    expect(fs.readFileSync(placed, "utf8")).toBe("new");
    expect(fs.readFileSync(same.app, "utf8")).toBe("old");
    expect(takePlace(placed, same.app)).toBe(same.app);
    expect(same.apps()).toEqual({ "Arroxy-linux-x64.AppImage": "new" });
    // Windows keeps no such mode, and has no AppImages.
    expect(process.platform === "win32" || (fs.statSync(same.app).mode & 0o100) !== 0).toBe(true);

    const versioned = update("Arroxy-1.0.1.AppImage");
    takePlace(await placeBeside(versioned.file, versioned.app, link), versioned.app);
    expect(versioned.apps()).toEqual({ "Arroxy-linux-x64.AppImage": "new" });

    const declined = update("arroxy");
    await placeBeside(declined.file, declined.app, link);
    await clearBeside(declined.app);
    expect(declined.apps()).toEqual({ arroxy: "old" });
  },
);
