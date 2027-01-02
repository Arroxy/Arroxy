// Windows' registry, read so that no letter is lost.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * A Windows registry key's text values, REG_SZ and REG_EXPAND_SZ (left
 * unexpanded), in the lines `reg query` prints
 * (`    <name>    REG_SZ|REG_EXPAND_SZ    <value>`), or undefined when it
 * can't be read, as where there is no such key.  Read through `reg export`,
 * whose file is UTF-16 and loses no letter: `reg query` prints in the
 * console's OEM code page, which turns a letter that page lacks into `?` (any
 * Cyrillic under 437, the Ukrainian `і` under 866), and PowerShell, which
 * reads the registry whole, adds about a second to every start.
 */
export const readRegistry = async (key: string): Promise<string | undefined> => {
  const file = path.join(os.tmpdir(), `arroxy-registry-${randomUUID()}.reg`);
  const reg = path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe");
  try {
    await new Promise<void>((resolve, reject) =>
      execFile(reg, ["export", key, file, "/y"], { timeout: 5_000, windowsHide: true }, (e) =>
        e === null ? resolve() : reject(e),
      ),
    );
    return registryLines(await fs.promises.readFile(file, "utf16le"));
  } catch {
    return undefined;
  } finally {
    await fs.promises.rm(file, { force: true }).catch(() => {});
  }
};

/** The text value `name` in the lines of `readRegistry`, unexpanded. */
export const registryValue = (lines: string, name: string): string | undefined =>
  lines
    .split("\r\n")
    .map((l) => /^ {4}(.+?) {4}REG_(?:EXPAND_)?SZ {4}(.*)$/.exec(l))
    .find((m) => m?.[1] === name)?.[2];

/**
 * The text values of the first key in a `reg export` file's text, in the
 * lines `reg query` prints, its default value named `(Default)`.  REG_SZ is quoted with `\\` and `\"` escaped, or
 * `hex(1):` when its data has no single string; REG_EXPAND_SZ is `hex(2):`;
 * both hex forms are UTF-16LE bytes ending in NULs, wrapped over lines that
 * end in `\`.  Values of other types are left out.
 */
export const registryLines = (text: string): string => {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const out: Array<string> = [];
  let keys = 0;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (line.startsWith("[")) {
      if (++keys > 1) break;
      continue;
    }
    while (line.endsWith("\\") && i + 1 < lines.length)
      line = line.slice(0, -1) + lines[++i]!.trim();
    const m = /^(?:"((?:[^"\\]|\\.)*)"|@)=(.*)$/.exec(line);
    if (m === null) continue;
    const name = (m[1] ?? "(Default)").replace(/\\(.)/g, "$1");
    const raw = m[2]!;
    const sz = /^"((?:[^"\\]|\\.)*)"$/.exec(raw);
    if (sz !== null) out.push(`    ${name}    REG_SZ    ${sz[1]!.replace(/\\(.)/g, "$1")}`);
    else if (raw.startsWith("hex(1):") || raw.startsWith("hex(2):")) {
      const bytes = Buffer.from(
        raw
          .slice(7)
          .split(",")
          .filter((x) => x !== "")
          .map((x) => parseInt(x, 16)),
      );
      const type = raw.startsWith("hex(1):") ? "REG_SZ" : "REG_EXPAND_SZ";
      out.push(`    ${name}    ${type}    ${bytes.toString("utf16le").replace(/\0+$/, "")}`);
    }
  }
  return out.join("\r\n");
};
