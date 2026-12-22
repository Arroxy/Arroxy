// A release ships only the schema its saved database holds (saved-databases.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { migrationHash, unsaved } from "./saved-databases.ts";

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
