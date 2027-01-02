// The fixture site as a long-lived process (site.ts):
// `node siteMain.ts --folder <scenario folder> --data <data folder> [--boots <n>]`.
// It serves the catalog and its levers, records itself in `site.json`, says
// `{"event":"ready"}` on stdout once a session with the daemon of the data
// folder is open, and ends once that daemon has exited, after its drain,
// whose downloads still reach the site; or on SIGTERM or SIGINT.  With
// `--boots`, it stays for that many daemons on the folder, one after
// another, each found within a minute of the last one's stop.

import * as fs from "node:fs";
import { parseArgs } from "node:util";
import { Effect, Schedule } from "effect";
import { connect, lockSettled } from "@arroxy/client/node/connect";
import { serveControl } from "@arroxy/fixture-site/control";
import * as fixture from "@arroxy/fixture-site/site";
import { startTelegram } from "@arroxy/fixture-site/telegram";
import { catalog } from "./catalog.ts";
import { readDiscovery } from "@arroxy/os/discovery";
import { removeRecord, TELEGRAM_HOST, toolsSiteFolder, writeRecord } from "./site.ts";

const say = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);

const { values } = parseArgs({
  options: { folder: { type: "string" }, data: { type: "string" }, boots: { type: "string" } },
});
const { folder, data } = values;
const boots = Number(values.boots ?? 1);
if (folder === undefined || data === undefined || !Number.isSafeInteger(boots) || boots < 1) {
  say({
    event: "failed",
    error: "usage: siteMain.ts --folder <folder> --data <folder> [--boots <n>]",
  });
  process.exit(64);
}

const { items, options } = catalog();
const telegram = await startTelegram({ id: 8_123_456_789, username: "sams_arroxy_bot" });
const site = await fixture.start(items, {
  ...options,
  tools: toolsSiteFolder(folder),
  beside: { ...options.beside, [TELEGRAM_HOST]: Number(new URL(telegram.at).port) },
});
const control = await serveControl(site, telegram);
writeRecord(folder, {
  pid: process.pid,
  pidStartedAt: String(Math.floor(performance.timeOrigin)),
  image: fs.realpathSync.native(process.execPath),
  proxy: site.proxy,
  control: control.url,
  token: control.token,
});

let ending = false;
const end = async (code: number) => {
  if (ending) return;
  ending = true;
  await control.close();
  await site.close();
  await telegram.close();
  // Said before the record goes, which `siteEnded` waits for.
  say({ event: "stopped" });
  removeRecord(folder, process.pid);
  process.exit(code);
};
process.once("SIGTERM", () => void end(0));
process.once("SIGINT", () => void end(0));

// The daemon may still be starting: the first session is with the daemon
// the discovery file names once it listens, found within a minute.  Its
// sessions close as its drain begins, so the site stays until its lock goes
// free: the daemon has exited.  Each later start is the next daemon the
// discovery file names, other than the last one, and needs no session: a
// scenario that ends within a moment of its daemon's start stops it while a
// session's `starting` wait still polls, and a session that never opens left
// the site waiting for a third start.  A lock that stays unreadable ends the
// wait too, as it did before: the site then has nothing to tell the daemon by.
const exited = Effect.gen(function* () {
  while ((yield* lockSettled(data)) === true) yield* Effect.sleep(20);
});
const nextStart = (last: string) =>
  Effect.promise(async () => {
    for (;;) {
      const start = readDiscovery(data)?.startId;
      if (start !== undefined && start !== last) return start;
      await new Promise((ok) => setTimeout(ok, 20));
    }
  }).pipe(Effect.timeout("1 minute"));
const first = Effect.suspend(() =>
  connect(data, "cli").pipe(
    Effect.retry({
      while: (e) => e.code === "none_running" || e.code === "unreachable",
      schedule: Schedule.spaced("20 millis"),
    }),
    Effect.timeout("1 minute"),
  ),
);
const opened = await Effect.runPromise(
  Effect.result(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* first;
        say({ event: "ready" });
        let last = s.hello.daemon.startId;
        yield* s.closed;
        for (let boot = 2; boot <= boots; boot++) last = yield* nextStart(last);
        yield* exited;
      }),
    ),
  ),
);
if (opened._tag === "Failure") say({ event: "failed", error: String(opened.failure) });
await end(opened._tag === "Failure" ? 1 : 0);
