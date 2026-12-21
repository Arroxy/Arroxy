// Usage reports across the process boundary: a daemon told a
// collector, driven only over the contract.  Where the law asks first the
// queue's record carries the question and nothing reaches the collector
// until a client answers it; where it only asks that the user is told, the
// daily report goes out from the start, with a notice that says so.  The
// daemon takes its place from `--os-region`, since what the OS says differs
// by machine; reading the OS itself is tested in `@arroxy/os`.

import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

// A collector recording each hit's query, whose next hit a test waits for.
const hits: Array<Record<string, string>> = [];
const waiting: Array<(h: Record<string, string>) => void> = [];
let collector: http.Server;
let url: string;
const nextHit = () =>
  new Promise<Record<string, string>>((resolve) => {
    waiting.push(resolve);
  });

beforeAll(async () => {
  collector = http.createServer((req, res) => {
    const hit = Object.fromEntries(new URL(req.url ?? "", "http://x").searchParams);
    hits.push(hit);
    waiting.splice(0).forEach((w) => w(hit));
    res.writeHead(204).end();
  });
  await new Promise<void>((resolve) => collector.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(collector.address() as AddressInfo).port}/collect`;
});
afterAll(async () => {
  collector.closeAllConnections();
  await new Promise((resolve) => collector.close(resolve));
});

const callIn = (data: string, method: string, payload: unknown) =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
  ) as Promise<Obj>;
// The queue's usage reports notices; a new core's record carries its
// first-start questions beside them.
const noticesIn = async (data: string) =>
  ((await callIn(data, "get", { ref: { _tag: "queue" } }))["notices"] as ReadonlyArray<Obj>).filter(
    (n) => String(n["code"]).startsWith("usage_reports"),
  );
const stopped = async (data: string, daemon: ReturnType<typeof startDaemon>) => {
  await Effect.runPromise(stop(data, "cli"));
  await daemon.exited;
};

describe("a daemon told where to report", () => {
  it("in a place that asks, waits for the question's answer, which sends the report by it", async () => {
    hits.length = 0;
    const data = tempFolder("data");
    const daemon = startDaemon(data, ["--reports-url", url, "--os-region", "DE"]);
    await daemon.next("ready");
    const [question] = await noticesIn(data);
    expect(question).toMatchObject({
      code: "usage_reports_unanswered",
      cause: "config",
      actions: [{ code: "allow_usage_reports" }, { code: "decline_usage_reports" }],
    });
    // Nothing has reached the collector, which the answer's report comes after,
    // and the setting says what a client's switch shows: off, not answered.
    expect(hits).toEqual([]);
    expect(
      await callIn(data, "get", { ref: { _tag: "setting", key: "usage_reports" } }),
    ).toMatchObject({ shipped: false, userSet: false });
    const reported = nextHit();
    const { _tag, ...payload } = (question!["actions"] as ReadonlyArray<Obj>)[0]!["call"];
    expect((await callIn(data, _tag, payload))["results"][0]).toMatchObject({
      outcome: "changed",
    });
    expect(await reported).toMatchObject({ sid: "arroxy", by: "answer" });
    expect(hits).toHaveLength(1);
    // The answer took the question off for every client.
    expect(await noticesIn(data)).toEqual([]);
    await stopped(data, daemon);
  });

  it("in a place that only tells the user, reports at once, with a notice that turns them off", async () => {
    hits.length = 0;
    const data = tempFolder("data");
    const reported = nextHit();
    const daemon = startDaemon(data, ["--reports-url", url, "--os-region", "GB"]);
    await daemon.next("ready");
    expect(await reported).toMatchObject({ sid: "arroxy", by: "default" });
    const [told] = await noticesIn(data);
    expect(told).toMatchObject({
      code: "usage_reports_on",
      actions: [{ code: "keep_usage_reports" }, { code: "turn_off_usage_reports" }],
    });
    // Reports are on here, so the setting's switch reads on until turned off.
    expect(
      await callIn(data, "get", { ref: { _tag: "setting", key: "usage_reports" } }),
    ).toMatchObject({ shipped: true, userSet: false });
    const { _tag, ...payload } = (told!["actions"] as ReadonlyArray<Obj>)[1]!["call"];
    await callIn(data, _tag, payload);
    expect(await noticesIn(data)).toEqual([]);
    expect(
      (await callIn(data, "get", { ref: { _tag: "setting", key: "usage_reports" } }))["spec"],
    ).toEqual({ value: false });
    await stopped(data, daemon);
  });
});
