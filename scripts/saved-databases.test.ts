// A release ships only the schema its saved database holds (saved-databases.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { git } from "./git.ts";
import { migrationHash, savedAt, unsaved, writeSavedAt } from "./saved-databases.ts";

it("a version counts as unsaved until its database and its note are both saved, and again once a migration is added or edited after that", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-databases-"));
  try {
    const shipped = [["CREATE TABLE a (x)"], ["CREATE TABLE b (x)"]];
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/isn't saved.*save-database\.ts 1\.2\.0/);
    fs.writeFileSync(
      path.join(dir, "1.2.0.json"),
      JSON.stringify({ schema: 2, migrations: shipped.map(migrationHash) }),
    );
    expect(unsaved("1.2.0", shipped, dir)).toMatch(/isn't saved/);
    fs.writeFileSync(path.join(dir, "1.2.0.db"), "");
    expect(unsaved("1.2.0", shipped, dir)).toBeUndefined();
    expect(unsaved("1.3.0", shipped, dir)).toMatch(/1\.3\.0's database isn't saved/);
    expect(unsaved("1.2.0", [...shipped, ["CREATE TABLE c (x)"]], dir)).toMatch(/other migrations/);
    expect(unsaved("1.2.0", [["CREATE TABLE a (y)"], shipped[1] ?? []], dir)).toMatch(
      /other migrations/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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
