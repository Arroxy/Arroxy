// A client that stops the daemon before the app's session opens ends the
// app, as a stop after it does: a daemon draining or gone is no failed start.

import { Effect } from "effect";
import { expect, it } from "vitest";
import { ENDED_AFTER_START, offersFor, type Standing } from "@arroxy/client/node/connect";
import { ConnectError } from "@arroxy/client/session";
import { whyNoSession } from "../src/daemon.ts";

const refused = (state: string) =>
  new ConnectError({
    code: "refused",
    message: `Not ready: ${state}`,
    refused: { code: "not_ready", message: `Not ready: ${state}`, params: { state } },
  });

// Why the app has no session after `failure`, with connect.ts `ended`
// finding the daemon it asks about as `now`, and the starts it asked about.
const after = async (failure: unknown, now: Standing | ConnectError = "stopped") => {
  const asked: Array<string> = [];
  const r = await Effect.runPromise(
    whyNoSession(failure, (startId: string) => {
      asked.push(startId);
      return typeof now === "string" ? Effect.succeed(now) : Effect.fail(now);
    }),
  );
  return { r, asked };
};

it("a daemon that is stopping or already gone is a client's stop, and any other failure is a failed start", async () => {
  const stopped = { r: "stopped", asked: [] };
  expect(await after(refused("stopping"))).toEqual(stopped);
  expect(await after(new ConnectError({ code: "none_running", message: "gone" }))).toEqual(stopped);
  // The app's own start, ended by a client's stop before the app could prove the daemon.
  expect(
    await after(new ConnectError({ code: "not_started", message: `${ENDED_AFTER_START}: gone` })),
  ).toEqual(stopped);
  for (const e of [
    // The app's own start whose core failed its boot says why: a failed
    // start, never a client's stop.
    new ConnectError({
      code: "not_started",
      message: "The daemon failed to start",
      failure: { code: "database_corrupt", params: {}, message: "The database is damaged" },
    }),
    refused("failed"),
    new ConnectError({ code: "not_answering", message: "hung" }),
    new ConnectError({ code: "not_started", message: "no" }),
    // An endpoint no discovery file named: no start to ask about.
    new ConnectError({ code: "unreachable", message: "closed" }),
    // A broken peer names no start: asked about at once, with no wait.
    new ConnectError({ code: "unexpected_frame", message: "Expected proof, got stopping" }),
    new Error("stopping"),
  ])
    expect(await after(e)).toEqual({ r: { failure: e }, asked: [] });
});

it("a daemon whose endpoint didn't answer, or that closed the connection as it opened, is asked about by the start its discovery file named, and reads as stopped, running, crashed or can't tell as it is found, or as a failure that offers Force stop when it is hung", async () => {
  // Hand-written, as connect.ts `local` fails a discovery file's endpoint
  // that doesn't answer.
  const unreachable = new ConnectError({
    code: "unreachable",
    message: "connect ENOENT",
    startId: "s",
  });
  // As session.ts fails a connection the daemon closed mid-handshake, as its
  // drain does, and connect.ts names its start.
  const closed = new ConnectError({
    code: "closed",
    message: "The daemon closed the connection",
    startId: "s",
  });
  const hung = new ConnectError({ code: "not_answering", message: "still holds the folder" });
  const seen = await Promise.all(
    (["stopped", "running", "crashed", "unknown", hung] as const).map(async (now) => {
      const { r, asked } = await after(unreachable, now);
      return { r: typeof r === "string" ? r : offersFor(r.failure as ConnectError), asked };
    }),
  );
  expect(seen).toEqual([
    { r: "stopped", asked: ["s"] },
    { r: "running", asked: ["s"] },
    { r: "crashed", asked: ["s"] },
    { r: "unknown", asked: ["s"] },
    { r: "hung", asked: ["s"] },
  ]);
  expect(await after(closed, "stopped")).toEqual({ r: "stopped", asked: ["s"] });
});
