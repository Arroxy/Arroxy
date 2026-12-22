// The copy a cookie database is read from holds live sign-ins.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { readCookieDatabase } from "../src/cookieDatabase.ts";
import { oldStore } from "./oldStore.ts";

// Windows gives a folder no such mode: there the user's own folder it lies in keeps others out.
it.skipIf(process.platform === "win32")(
  "the copy a cookie database is read from can be opened by this user alone, over one a crash left, and is gone after",
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cookie-database-"));
    try {
      const file = oldStore(root, []);
      const scratch = path.join(root, "copy");
      fs.mkdirSync(scratch, { mode: 0o755 });
      fs.writeFileSync(path.join(scratch, "Cookies"), "left by a crash");
      const mode = readCookieDatabase(file, scratch, () => fs.statSync(scratch).mode & 0o777);
      expect(mode).toBe(0o700);
      expect(fs.existsSync(scratch)).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
