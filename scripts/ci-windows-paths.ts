// CI, on a Windows runner, before the tests: puts the paths the tests make
// and the core reads back from a tool or from Windows where a single-byte
// code page loses them.  Windows prints a path through the console's code
// page, a frozen Python tool through the system's, and both turn a letter
// the page lacks into `?`: a known folder OneDrive's backup moved to
// `…\OneDrive\Зображення` read as `?`s, and gallery-dl's printed path under
// it never matched its file.  Each of those reached the release's cold test,
// since every gate path was ASCII.
//
// So the job's temp folder, under which the tests make their folders,
// downloads, data folders, homes and install folders (and the tools a test's
// core installs there), and the user's known folders (Windows' `User Shell
// Folders`, which the core reads for Downloads, Videos and the rest) move to
// folders named in Cyrillic and Chinese with a space, which no single-byte
// code page holds together.  The checkout, and RUNNER_TEMP with the tools
// cache and the packages, stay where the runner puts them.  It fails unless
// the runner's system code pages are single-byte (`singleByte`): under UTF-8
// or a page that holds both scripts no test could catch the garbling, and the
// gate would pass it unseen; `ci-windows-paths.test.ts` checks, where the
// tests run, that the console's page is single-byte and the temp folder moved.
// A runner is a fresh overlay of its clean set each job, so nothing here
// outlives the job.
//
//   node scripts/ci-windows-paths.ts      does nothing on Linux and macOS
//
// Later steps get TEMP and TMP through $GITHUB_ENV.

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { win32 } from "node:path";

/** A folder name in two scripts and with a space, so no single-byte code page holds every letter. */
export const OTHER_SCRIPTS = "Тека 文件夹";

/** The known folders the core reads (core's host.ts, `windowsNames`), each at its new name. */
const KNOWN: ReadonlyArray<readonly [string, string]> = [
  ["{374DE290-123F-4565-9164-39C4925E467B}", "Завантаження 下载"],
  ["My Music", "Музика 音乐"],
  ["My Video", "Відео 视频"],
  ["My Pictures", "Зображення 图片"],
  ["Personal", "Документи 文档"],
  ["Desktop", "Робочий стіл 桌面"],
];

const SHELL_FOLDERS =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";

/**
 * Whether Windows' code page `page` is single-byte: not UTF-8 (65001) nor
 * one of the double-byte pages (Japanese, Chinese, Korean), which hold
 * Cyrillic and Chinese letters together.
 */
export const singleByte = (page: string | undefined): boolean =>
  page !== undefined &&
  /^\d+$/.test(page) &&
  !["932", "936", "949", "950", "1361", "54936", "65001"].includes(page);

/** The code page of the console this process's children print through, as `chcp` says it. */
export const consolePage = (): string | undefined =>
  /(\d+)\D*$/.exec(execFileSync("cmd", ["/d", "/c", "chcp"], { encoding: "utf8" }))?.[1];

if (process.platform === "win32" && import.meta.main) {
  const reg = win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "reg.exe");
  const pages = execFileSync(
    reg,
    ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage"],
    { encoding: "utf8" },
  );
  const page = (name: string) =>
    new RegExp(`^\\s+${name}\\s+REG_SZ\\s+(\\d+)`, "m").exec(pages)?.[1];
  const oem = page("OEMCP");
  const ansi = page("ACP");
  const step = (() => {
    try {
      return consolePage();
    } catch {
      return undefined;
    }
  })();
  console.log(
    `code pages: OEM ${oem ?? "unknown"}, system (ANSI) ${ansi ?? "unknown"}, this step's console ${step ?? "unknown"}`,
  );
  if (!singleByte(oem) || !singleByte(ansi)) {
    console.error(
      "This runner's code pages are UTF-8, double-byte or unknown, so no test can catch a path that a single-byte code page garbles: set the runner's system locale back to a single-byte one (English, code page 437 and 1252).",
    );
    process.exit(1);
  }

  const before = process.env["TEMP"];
  if (before === undefined) throw new Error("TEMP isn't set: Windows sets it for every user");
  const temp = win32.join(before, OTHER_SCRIPTS);
  mkdirSync(temp, { recursive: true });
  const env = process.env["GITHUB_ENV"];
  if (env === undefined) throw new Error("GITHUB_ENV isn't set: run this as a CI step");
  appendFileSync(env, `TEMP=${temp}\nTMP=${temp}\n`);
  console.log(`temp folder: ${temp}`);

  const home = process.env["USERPROFILE"]!;
  for (const [name, folder] of KNOWN) {
    mkdirSync(win32.join(home, "OneDrive", folder), { recursive: true });
    execFileSync(reg, [
      "add",
      SHELL_FOLDERS,
      "/v",
      name,
      "/t",
      "REG_EXPAND_SZ",
      "/d",
      `%USERPROFILE%\\OneDrive\\${folder}`,
      "/f",
    ]);
    console.log(`known folder ${name}: %USERPROFILE%\\OneDrive\\${folder}`);
  }
}
