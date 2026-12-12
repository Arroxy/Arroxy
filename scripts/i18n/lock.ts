// One run per language: a command that writes a language's files holds
// `i18n/state/<lang>.lock`, created with the `wx` flag and holding its pid,
// so a second run, which would overwrite the first's chunks, is refused.  A
// lock whose pid no longer runs, left by a crash, is replaced.  The lock is
// released when the command ends, however it ends.

import * as fs from "node:fs";
import * as path from "node:path";

/** A language another run holds. */
export class Locked extends Error {}

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Runs `work` holding `lang`'s lock; throws `Locked` when a live process holds it. */
export const withLock = async <T>(
  base: string,
  lang: string,
  work: () => Promise<T>,
): Promise<T> => {
  const file = path.join(base, "i18n", "state", `${lang}.lock`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let tries = 0; ; tries++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx" });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = Number.parseInt(fs.readFileSync(file, "utf8"), 10);
      if (tries > 0 || !Number.isInteger(pid) || running(pid))
        throw new Locked(
          `another run holds ${lang} (pid ${Number.isInteger(pid) ? pid : "unknown"}): wait for it, or remove ${path.relative(base, file)} if it is gone`,
        );
      fs.rmSync(file, { force: true });
    }
  }
  try {
    return await work();
  } finally {
    fs.rmSync(file, { force: true });
  }
};
