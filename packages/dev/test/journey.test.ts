// What a failed journey keeps of its folder for CI's evidence: the
// folder as a shell journey leaves it, laid out by hand after one from a red
// Linux run (the dev daemon's, the site's and the reaper's log at its top,
// the app's Chromium profile under `data/shell`) and after where the app's
// own daemon logs (packages/shell/src/daemon.ts, `data/daemon.log`).

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { keepLogs } from "../src/journey.ts";
import { tempFolder } from "../src/temp.ts";

it("a failed journey keeps its daemons', site's and reaper's logs at their places, not its app profile's, and keeps nothing of a folder that is gone", () => {
  const folder = tempFolder("journey");
  const write = (file: string, data: string) => {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), data);
  };
  write("daemon.log", '{"event":"ready"}\n');
  write("site.log", "GET /watch?v=a\n");
  write("reaper.log", '{"stopped":[]}\n');
  write("data/daemon.log", '{"event":"listening"}\n');
  write("data/shell/Local Storage/leveldb/000003.log", "chromium's storage");
  write("data/arroxy.db", "a database");
  const into = path.join(tempFolder("reports"), "logs", "journey-AbC1");

  keepLogs(folder, into);

  expect(
    fs
      .readdirSync(into, { recursive: true, encoding: "utf8" })
      .filter((f) => fs.statSync(path.join(into, f)).isFile())
      .map((f) => f.split(path.sep).join("/"))
      .sort(),
  ).toEqual(["daemon.log", "data/daemon.log", "reaper.log", "site.log"]);
  expect(fs.readFileSync(path.join(into, "site.log"), "utf8")).toBe("GET /watch?v=a\n");
  expect(fs.readFileSync(path.join(into, "data", "daemon.log"), "utf8")).toBe(
    '{"event":"listening"}\n',
  );
  const gone = path.join(folder, "gone");
  expect(keepLogs(gone, path.join(into, "gone"))).toEqual([]);
});
