// Why a call failed, as a client tells a person (live.ts, `callFailureText`):
// in its language, never the core's English.

import { expect, it } from "vitest";
import { catalogs } from "../src/catalogs.ts";
import { CallRefused, callFailureText } from "../src/live.ts";
import { ConnectError, connectFailureCodes, connectFailureText, Refused } from "../src/session.ts";
import { codeKey, text, translator } from "../src/text.ts";

// Refusals as the core sends them (contract calls.ts, `Refusal`): the
// message is the core's English, which a person never reads.
const stale = { _tag: "stale", message: "stale", changed: [] };
const invalid = {
  _tag: "invalid",
  message: "invalid payload",
  problems: [{ code: "missing", message: "is missing", path: ["inputs"] }],
};
// Hand-written, modeled on session.ts's end of a connection and on
// connect.ts's start that found no desktop.
const closed = new ConnectError({ code: "closed", message: "The daemon closed the connection" });
const noDisplay = new ConnectError({
  code: "not_started",
  message: "Arroxy closed before its core started (1)",
  noDisplay: true,
});

it("a refused call, a lost connection or another failure says why in the person's language: a refusal by its kind and each problem it names, as a session or the live client rejects it, a connection by what went wrong with it", () => {
  const en = translator("en", catalogs);
  expect(
    [
      new Refused({ refusal: stale }),
      new CallRefused(invalid),
      closed,
      noDisplay,
      new Error("disk full"),
    ].map((e) => callFailureText(en, e)),
  ).toEqual([
    "Changed since you last saw it; look again",
    "Some values aren't ones this core accepts\nRequired",
    "The core closed the connection",
    "No desktop session was found to show Arroxy in",
    "disk full",
  ]);
  const de = translator("de", catalogs);
  expect(
    [new Refused({ refusal: stale }), new CallRefused(invalid)].map((e) => callFailureText(de, e)),
  ).toEqual([
    "Seit dem letzten Ansehen geändert; sehen Sie noch einmal nach",
    "Einige Werte werden von diesem Kern nicht akzeptiert\nErforderlich",
  ]);
});

// Hand-written, modeled on Node's errors from `fs` (a SystemError's `code`,
// `syscall`, `path` and `dest`), as installing the `arroxy` command meets
// them: a link made at `dest` to `path`, a file renamed aside from `path`.
const osError = (code: string, syscall: string, at: { path?: string; dest?: string }) =>
  Object.assign(new Error(`${code}: failed, ${syscall} '${at.path ?? ""}'`), {
    code,
    syscall,
    ...at,
  });

it("an OS error a person can meet says what it was in the catalog's words, naming the file a person knows it by, and one this client can't word says its own message", () => {
  const en = translator("en", catalogs);
  const failures = [
    osError("EACCES", "symlink", { path: "/opt/arroxy/cli", dest: "/usr/local/bin/arroxy" }),
    osError("EPERM", "unlink", { path: "/usr/local/bin/arroxy" }),
    osError("EROFS", "symlink", { path: "/opt/arroxy/cli", dest: "/usr/local/bin/arroxy" }),
    osError("ENOSPC", "copyfile", { path: "/opt/arroxy/cli", dest: "/home/a/.local/bin/arroxy" }),
    osError("ENOENT", "scandir", { path: "/home/a/.local/bin" }),
    osError("EBUSY", "rename", { path: "C:\\A\\arroxy.exe", dest: "C:\\A\\arroxy.exe.old" }),
    osError("EMFILE", "open", { path: "/home/a/.local/bin/arroxy" }),
    osError("EACCES", "spawn", {}),
  ];
  expect(failures.map((e) => callFailureText(en, e))).toEqual([
    "Arroxy doesn't have permission to use /usr/local/bin/arroxy",
    "Arroxy doesn't have permission to use /usr/local/bin/arroxy",
    "/usr/local/bin/arroxy is on a drive that can't be written to",
    "The drive that holds /opt/arroxy/cli is full",
    "/home/a/.local/bin wasn't found",
    "C:\\A\\arroxy.exe is in use by another program",
    "EMFILE: failed, open '/home/a/.local/bin/arroxy'",
    "EACCES: failed, spawn ''",
  ]);
});

it("every reason a client's connection fails for has words, so a new one can't reach a person as the client's English", () => {
  const en = translator("en", catalogs);
  const unworded = connectFailureCodes.filter(
    (code) => en(codeKey("connect_failure", code), { defaultValue: "" }) === "",
  );
  expect(unworded).toEqual([]);
});

it("a core that refuses a connection says why in a user's words: no contract number, no state's code, each state a sentence of its own", () => {
  const en = translator("en", catalogs);
  // As the daemon sends them (core daemon.ts, handshake.ts `refusals`).
  const refused = (code: string, message: string, params?: object) =>
    text(en, "handshake_refusal", { code, message, ...(params ? { params } : {}) });
  const states = ["starting", "migrating", "stopping"];
  const said = [
    refused("contract_mismatch", "Contract 7 here, 6 in the client", { daemon: 7, client: 6 }),
    ...states.map((state) => refused("not_ready", `Not ready: ${state}`, { state })),
    refused("proof_failed", "The proof didn't match"),
  ];
  expect(said.filter((l) => /\d|[Cc]ontract|[Pp]roof|Not ready|migrating/.test(l))).toEqual([]);
  expect(new Set(said).size).toBe(said.length);
});

it("a failed start's details follow its line however a client words codes, so the window's own words keep the backup a failed migration made", () => {
  const en = translator("en", catalogs);
  // Hand-written, modeled on a boot that failed migrating (contract handshake.ts, BootFailure).
  const failed = new ConnectError({
    code: "not_started",
    message: "Arroxy's core couldn't start",
    failure: {
      code: "migration_failed",
      message: "Updating the database failed at version 12",
      params: { schema: 12, backup: "/data/backup-2026-12-16.db" },
    },
  });
  // A client's own words that name the version, as the catalog's do.
  const words = (kind: string, c: { readonly code: string }) => `[${kind}.${c.code} 12]`;
  expect(callFailureText(en, failed, words)).toBe(
    "[boot_failure.migration_failed 12]\nbackup: /data/backup-2026-12-16.db",
  );
});

it("a start that found too little room for its update says how much to free as a size in its language, with no line of raw bytes, and names the folder", () => {
  const failed = new ConnectError({
    code: "not_started",
    message: "Arroxy's core couldn't start",
    failure: {
      code: "no_room",
      message: "There isn't enough room on the disk",
      params: { path: "/data", missing: 630_000_000 },
    },
  });
  const said = connectFailureText(translator("en", catalogs), failed);
  expect(said).toContain("Free up about 630 MB, then try again.");
  expect(said.split("\n").slice(1)).toEqual(["/data"]);
  expect(connectFailureText(translator("uk", catalogs), failed)).toMatch(/630\sМБ/);
});
