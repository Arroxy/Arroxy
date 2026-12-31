// A release ships only the schema its saved database holds (saved-databases.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { git } from "./git.ts";
import { migrationHash, savedAt, unsaved, unsavedBefore, writeSavedAt } from "./saved-databases.ts";

it("a version counts as unsaved until its database, its note and its queues with work in flight are all saved, and again once a migration is added or edited after that", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "saved-databases-"));
  const dir = path.join(root, "databases");
  const inFlight = path.join(root, "in-flight");
  fs.mkdirSync(dir);
  fs.mkdirSync(inFlight);
  try {
    const shipped = [["CREATE TABLE a (x)"], ["CREATE TABLE b (x)"]];
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/isn't saved.*save-database\.ts 1\.2\.0/);
    fs.writeFileSync(
      path.join(dir, "1.2.0.json"),
      JSON.stringify({ schema: 2, migrations: shipped.map(migrationHash) }),
    );
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/isn't saved/);
    fs.writeFileSync(path.join(dir, "1.2.0.db"), "");
    const queues = (hows: ReadonlyArray<string>, ran = shipped) => {
      for (const how of hows) {
        fs.writeFileSync(path.join(inFlight, `1.2.0-${how}.db`), "");
        fs.writeFileSync(
          path.join(inFlight, `1.2.0-${how}.json`),
          JSON.stringify({ migrations: ran.map(migrationHash) }),
        );
      }
    };
    queues(["quit"]);
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/work in flight aren't saved/);
    queues(["killed", "windows-quit", "windows-killed"], [["CREATE TABLE a (y)"]]);
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/in flight ran other migrations/);
    queues(["killed", "windows-quit", "windows-killed"]);
    expect(unsaved("1.2.0", shipped, dir)).toBeUndefined();
    expect(unsaved("1.3.0", shipped, dir)).toMatch(/1\.3\.0's database isn't saved/);
    expect(unsaved("1.2.0", [...shipped, ["CREATE TABLE c (x)"]], dir)).toMatch(/other migrations/);
    expect(unsaved("1.2.0", [["CREATE TABLE a (y)"], shipped[1] ?? []], dir)).toMatch(
      /other migrations/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("a commit's saved databases are the ones it holds, byte for byte, whatever the checkout holds", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "saved-databases-"));
  try {
    const folder = path.join(root, "packages/core/test/captured/databases");
    const bytes = Buffer.from([0x53, 0x00, 0xff, 0xfe, 0x0a]);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "1.2.0.db"), bytes);
    fs.writeFileSync(path.join(folder, "1.2.0.json"), "its note");
    git(["init", "-q"], root);
    git(["add", "."], root);
    const who = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    git([...who, "-c", "commit.gpgsign=false", "commit", "-qm", "saved"], root);
    fs.writeFileSync(path.join(folder, "1.2.0.db"), "another");
    fs.writeFileSync(path.join(folder, "1.3.0.json"), "not in the commit");
    expect(savedAt("HEAD", root)).toEqual(["1.2.0"]);
    const [database, note] = writeSavedAt("HEAD", "1.2.0", path.join(root, "out"), root);
    expect(fs.readFileSync(database)).toEqual(bytes);
    expect(fs.readFileSync(note, "utf8")).toBe("its note");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("a release is refused while a version published before it has no saved database, as one released from a branch of its own", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "saved-databases-"));
  const dir = path.join(root, "databases");
  const inFlight = path.join(root, "in-flight");
  fs.mkdirSync(dir);
  fs.mkdirSync(inFlight);
  try {
    for (const v of ["1.3.0", "1.10.0"]) {
      fs.writeFileSync(path.join(dir, `${v}.json`), "{}");
      fs.writeFileSync(path.join(dir, `${v}.db`), "");
    }
    // 1.3.3 is the first whose queues are saved too.
    expect(unsavedBefore("1.11.0", ["1.3.0", "1.10.0"], dir)).toMatch(/1\.10\.0's database or/);
    for (const how of ["quit", "killed", "windows-quit", "windows-killed"])
      for (const end of ["db", "json"])
        fs.writeFileSync(path.join(inFlight, `1.10.0-${how}.${end}`), "{}");
    // Old Arroxy's versions, its own and later ones ask for none.
    expect(unsavedBefore("1.11.0", ["0.7.4", "1.3.0", "1.10.0", "1.11.0", "2.0.0"], dir)).toBe(
      undefined,
    );
    expect(unsavedBefore("1.11.0", ["1.3.0", "1.3.3", "1.10.0"], dir)).toMatch(
      /1\.3\.3's database or.*v1\.3\.3/,
    );
    expect(() => unsavedBefore("1.11.0", [], dir)).toThrow(/no published version/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
