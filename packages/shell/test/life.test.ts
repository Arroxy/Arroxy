// The app's life with its core once a session ends or can't open
// (ARCHITECTURE.md, Daemon, "A core that sends nothing for a start's
// time ends the session").
// The app journeys run a core that dies, one hung before the app starts and
// a client's stop end to end; a core hanging mid-session takes 20 to 25 s
// (more translated) before the app asks, past their limit, so its path is checked here.  So is
// a start a newer app's core refuses, which a journey's core, built at this
// app's version, can't report: the journeys' failed boot takes the same path.

import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "@effect/vitest";
import type { Standing } from "@arroxy/client/node/connect";
import { ConnectError } from "@arroxy/client/session";
import { type CoreBox, type LifeHost, live, servesAgain, type Started } from "../src/life.ts";

// Hand-written, modeled on connect.ts `ended` for a core that still holds
// its folder but no longer answers.
const hung = new ConnectError({
  code: "not_answering",
  message: "The daemon no longer answers but still holds the data folder",
});

// A host whose sessions, ends and answers go as scripted, in order, and
// that records what the app asked and each start it made.
const host = (o: {
  sessions: Array<string>;
  ends: Array<Standing | ConnectError>;
  answers?: Array<"restart" | "quit" | "again">;
  quitAfter?: number;
  // Whether the hung core answers again, which settles the question.
  answersAgain?: boolean;
  // How making sure of the core that answered again went.
  again?: Started;
}) => {
  const asked: Array<{ box: CoreBox; answers: ReadonlyArray<string> }> = [];
  const looks: Array<AbortSignal> = [];
  let restarts = 0;
  let agains = 0;
  let opened = 0;
  const h: LifeHost = {
    restart: async () => {
      restarts++;
      return { started: true, replaced: false };
    },
    again: async () => {
      agains++;
      return o.again ?? { started: false, replaced: false };
    },
    session: Effect.sync(() => {
      opened++;
      return o.sessions.shift()!;
    }),
    ended: () => {
      const e = o.ends.shift()!;
      return typeof e === "string" ? Effect.succeed(e) : Effect.fail(e);
    },
    ask: async (box, answers, answered) => {
      asked.push({ box, answers });
      // A core that answers again answers the question, as question.ts closes it.
      return answered !== undefined && o.answersAgain === true
        ? answered.then(() => "again" as const)
        : o.answers!.shift()!;
    },
    answersAgain: (signal) => {
      looks.push(signal);
      return o.answersAgain === true ? Promise.resolve() : new Promise(() => {});
    },
    errorBox: () => {
      throw new Error("No error box expected");
    },
    quitting: () => opened === o.quitAfter,
    log: "/data/daemon.log",
    hungLog: () => "/data/core.log",
  };
  return { h, asked, looks, restarts: () => restarts, agains: () => agains, opened: () => opened };
};

it("a session whose core stops answering asks Force stop or Quit, saying the core doesn't answer; once Force stop ends it, a new core's session follows, and Quit from that question ends the app", async () => {
  // Force stop that ended the core is answered as Restart (question.ts).
  const t = host({
    sessions: ["start-1", "start-2"],
    ends: [hung, hung],
    answers: ["restart", "quit"],
  });
  const end = await live({ started: true, replaced: false }, t.h);
  expect({
    end,
    asked: t.asked,
    restarts: t.restarts(),
    opened: t.opened(),
  }).toEqual({
    end: "gave_up",
    asked: [
      {
        box: {
          type: "error",
          message: "Arroxy's core doesn't answer.",
          detail: "The core is running but stopped answering\nIts log is /data/core.log.",
        },
        answers: ["force_stop", "quit"],
      },
      {
        box: {
          type: "error",
          message: "Arroxy's core doesn't answer.",
          detail: "The core is running but stopped answering\nIts log is /data/core.log.",
        },
        answers: ["force_stop", "quit"],
      },
    ],
    restarts: 1,
    opened: 2,
  });
});

// Bug: the box about a core that doesn't answer stayed after the core
// answered again, and the app opened no session with it meanwhile, so a
// setting made then, such as opening at login, never reached the system.
it("a core that stops answering and then answers again closes its question by itself, and a session opens once the app made sure of that core, with no Restart; one a client stopped meanwhile ends the app; only a hung core's question is looked after so", async () => {
  const t = host({
    sessions: ["start-1", "start-1"],
    ends: [hung],
    answersAgain: true,
    quitAfter: 2,
  });
  const end = await live({ started: true, replaced: false }, t.h);
  expect({
    end,
    answers: t.asked.map((a) => a.answers),
    opened: t.opened(),
    restarts: t.restarts(),
    agains: t.agains(),
    lookEnded: t.looks.map((s) => s.aborted),
  }).toEqual({
    end: "quitting",
    answers: [["force_stop", "quit"]],
    opened: 2,
    restarts: 0,
    agains: 1,
    lookEnded: [true],
  });
  const stopped = host({
    sessions: ["start-1"],
    ends: [hung],
    answersAgain: true,
    again: { failure: new ConnectError({ code: "none_running", message: "No daemon" }) },
  });
  expect(await live({ started: true, replaced: false }, stopped.h)).toBe("stopped");
  const crash = host({ sessions: [], ends: ["crashed"], answers: ["quit"] });
  await live({ failure: unreachable }, crash.h);
  expect(crash.looks).toEqual([]);
});

// Bug: any answer closed the question, so a core stuck in its drain, which
// still says it is stopping, took Force stop away and the app quit.
it.effect(
  "a hung core that answers only that it is stopping isn't back, and one that serves is",
  () =>
    Effect.gen(function* () {
      let answers = 0;
      const looks = yield* Effect.forkChild(
        servesAgain(
          Effect.suspend(() => {
            answers++;
            return answers === 1
              ? Effect.fail(hung)
              : Effect.succeed({ state: { code: answers < 5 ? "stopping" : "ready" } });
          }),
        ),
      );
      yield* TestClock.adjust("3 seconds");
      expect(looks.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(looks)).state.code).toBe("ready");
    }),
);

// Hand-written, modeled on connect.ts `local`: a connect whose endpoint,
// named by the discovery file of start "start-1", didn't answer.
const unreachable = new ConnectError({
  code: "unreachable",
  message: "connect ENOENT",
  startId: "start-1",
});

it("a core that ended without a stop, or whose folder can't tell how it went, as the app's first session opens or once a session closed, asks Restart or Quit, saying it stopped unexpectedly and where its log is", async () => {
  const question = {
    box: {
      type: "error",
      message: "Arroxy's core stopped unexpectedly.",
      detail: "Its log is /data/daemon.log.",
    },
    answers: ["restart", "quit"],
  };
  const runs = [
    { state: { failure: unreachable }, sessions: [], ends: ["crashed" as const] },
    { state: { failure: unreachable }, sessions: [], ends: ["unknown" as const] },
    {
      state: { started: true, replaced: false },
      sessions: ["start-1"],
      ends: ["unknown" as const],
    },
  ];
  const seen = await Promise.all(
    runs.map(async (r) => {
      const t = host({ sessions: r.sessions, ends: r.ends, answers: ["quit"] });
      const end = await live(r.state, t.h);
      return { end, asked: t.asked, restarts: t.restarts() };
    }),
  );
  expect(seen).toEqual(runs.map(() => ({ end: "gave_up", asked: [question], restarts: 0 })));
});

it("a start a newer app's core refuses, whether its boot failed or it runs a newer contract, offers only Quit and says to use that version and why, starting no core", async () => {
  // Hand-written, modeled on the core's refusals (handshake.ts `not_ready`
  // and `contract_mismatch`) as session.ts `open` passes them on; any app
  // version this checkout builds is older than 999999.
  const failure = {
    code: "database_corrupt",
    params: { path: "/data/arroxy.db" },
    message: "The database is damaged",
  } as const;
  const newerFailed = new ConnectError({
    code: "refused",
    message: "Not ready: failed",
    refused: { code: "not_ready", message: "Not ready: failed", params: { state: "failed" } },
    failure,
    appVersion: "999999.0.0",
  });
  const newerContract = new ConnectError({
    code: "refused",
    message: "Contract 3 here, 2 in the client",
    refused: {
      code: "contract_mismatch",
      message: "Contract 3 here, 2 in the client",
      params: { daemon: 3, client: 2 },
      older: "client",
    },
  });
  const ends = await Promise.all(
    [newerFailed, newerContract].map(async (e) => {
      const t = host({ sessions: [], ends: [], answers: ["quit"] });
      const end = await live({ failure: e }, t.h);
      return { end, asked: t.asked, restarts: t.restarts(), opened: t.opened() };
    }),
  );
  expect(ends).toEqual([
    {
      end: "gave_up",
      asked: [
        {
          box: {
            type: "error",
            message:
              "A newer version of Arroxy started Arroxy's core, which couldn't start. Restart it from that version.",
            detail: "The database is damaged\npath: /data/arroxy.db",
          },
          answers: ["quit"],
        },
      ],
      restarts: 0,
      opened: 0,
    },
    {
      end: "gave_up",
      asked: [
        {
          box: {
            type: "error",
            message: "A newer version of Arroxy is running. Use that one.",
            detail:
              "The core that runs is from another version of Arroxy\nIts log is /data/daemon.log.",
          },
          answers: ["quit"],
        },
      ],
      restarts: 0,
      opened: 0,
    },
  ]);
});
