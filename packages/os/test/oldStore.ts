// The cookie database old Arroxy's Explore left, for tests: the one a real
// Chromium wrote (packages/shell/test/fixtures/capture-cookies.cjs), holding
// invented cookies.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const captured = fileURLToPath(
  new URL("../../shell/test/fixtures/chromium-cookies.sqlite", import.meta.url),
);

export interface Row {
  readonly host: string;
  readonly name: string;
  readonly value?: string;
  readonly encrypted?: string;
  readonly topSite?: string;
  // Seconds since 1970; absent for one that ends with its session.
  readonly expires?: number;
  readonly secure?: boolean;
  readonly httpOnly?: boolean;
  readonly sameSite?: number;
}

/**
 * Makes the store in `folder`, old Arroxy's data folder, holding `rows`
 * alone, at `at` in Explore's partition; answers its file.
 */
export const oldStore = (
  folder: string,
  rows: ReadonlyArray<Row>,
  at: "Cookies" | "Network/Cookies" = "Cookies",
): string => {
  const file = path.join(folder, "Partitions", "arroxy-explore", at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(captured, file);
  const db = new DatabaseSync(file);
  db.exec("DELETE FROM cookies");
  const insert = db.prepare(
    `INSERT INTO cookies VALUES (0, ?, ?, ?, ?, CAST(? AS BLOB), '/', ?, ?, ?, 0, ?, ?, 1, ?, 2, 443, 0, 0, 0)`,
  );
  for (const r of rows)
    insert.run(
      r.host,
      r.topSite ?? "",
      r.name,
      r.value ?? "",
      r.encrypted ?? "",
      r.expires === undefined ? 0 : (BigInt(r.expires) + 11_644_473_600n) * 1_000_000n,
      r.secure === true ? 1 : 0,
      r.httpOnly === true ? 1 : 0,
      r.expires === undefined ? 0 : 1,
      r.expires === undefined ? 0 : 1,
      r.sameSite ?? -1,
    );
  db.close();
  return file;
};
