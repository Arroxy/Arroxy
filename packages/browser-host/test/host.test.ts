// What the browser host makes of an extension's messages, with a core of the
// test's own behind it, and of a browser's bytes.

import { Effect, Stream } from "effect";
import { expect, it } from "vitest";
import { type ArroxyState, LONGEST_READ } from "@arroxy/contract/browserHost";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { Refused } from "@arroxy/client/session";
import { frame, frameReader } from "../src/frames.ts";
import { type Door, makeHost } from "../src/host.ts";

type Message = { readonly [k: string]: any };
type Core = NonNullable<ReturnType<Door["session"]>>;

// An extension that has said hello to a host in front of `core`, ready unless
// `state` says otherwise.
const extension = async (
  core: Partial<Core>,
  { contract = CONTRACT_VERSION, state = { is: "ready" } as ArroxyState } = {},
) => {
  const raw: Array<string> = [];
  const opened: Array<boolean | string> = [];
  const session = {
    call: () => Effect.succeed({}),
    watch: () => Stream.empty,
    ...core,
  } as Core;
  const host = makeHost(
    {
      known: Promise.resolve(state),
      onChange: () => {},
      session: () => (state.is === "ready" ? session : undefined),
      open: async (window, task) => {
        opened.push(task ?? window);
        return true;
      },
    },
    (json) => void raw.push(json),
  );
  // Lets what was asked be answered: nothing here waits on anything outside.
  const settled = () => new Promise((r) => setTimeout(r, 0));
  const send = async (...ms: ReadonlyArray<object>) => {
    for (const m of ms) host.receive(m);
    await settled();
  };
  await send({ hello: { contract, version: "1" } });
  const got = () => raw.splice(0).map((j) => JSON.parse(j) as Message);
  return { host, raw, got, send, opened };
};

it("only a start and a show open Arroxy, whatever else an extension sends while it is closed", async () => {
  const { send, got, opened } = await extension({}, { state: { is: "closed" } });
  got();
  await send(
    { id: 1, call: "find", payload: { of: { _tag: "task" } } },
    { id: 2, watch: true, payload: { of: { _tag: "task" } } },
    { id: 3, stop: true },
    { id: 4, call: "update", payload: {} },
    { id: 5, start: "yes" },
  );
  const looked = { got: got(), opened: [...opened] };
  // Two presses at once open it once.
  await send({ id: 6, start: true }, { id: 7, show: "window" }, { id: 8, show: "window" });
  expect({ looked, pressed: { got: got(), opened } }).toEqual({
    looked: {
      got: [
        { id: 1, failed: "not_ready" },
        { id: 2, failed: "not_ready" },
        { id: 3, failed: "unsupported" },
        { id: 4, failed: "unsupported" },
        { id: 5, failed: "unsupported" },
      ],
      opened: [],
    },
    pressed: {
      got: [
        { id: 6, ok: {} },
        { id: 7, ok: {} },
        { id: 8, ok: {} },
      ],
      opened: [false, true],
    },
  });
});

it("Arroxy is opened at the download a show names, and where it was for a name that is no download's id", async () => {
  const { send, opened } = await extension({});
  await send({ id: 1, show: "window", task: "t_q6hv8dew" });
  await send({ id: 2, show: "window", task: "t1 --data /elsewhere" });
  expect(opened).toEqual(["t_q6hv8dew", true]);
});

it("an extension built for a contract this Arroxy doesn't know hears that Arroxy is the older side, and no call of it goes on", async () => {
  const called: Array<string> = [];
  const { send, got } = await extension(
    { call: (m) => Effect.sync(() => called.push(m)) },
    { contract: CONTRACT_VERSION + 1 },
  );
  await send({ id: 1, call: "find", payload: {} });
  expect({ got: got(), called }).toEqual({
    got: [
      {
        hello: {
          contracts: [1, CONTRACT_VERSION],
          app: expect.any(String),
          state: { is: "core_older" },
        },
      },
      { id: 1, failed: "not_ready" },
    ],
    called: [],
  });
});

it("an answer longer than a browser takes arrives whole, in pieces each short enough", async () => {
  const names = Array.from({ length: 60_000 }, (_, n) => `"Відео" \\ 😀 ${n}`);
  const { send, got, raw } = await extension({ call: () => Effect.succeed({ names }) });
  got();
  await send({ id: 1, call: "find", payload: {} });
  const longest = Math.max(...raw.map((j) => Buffer.byteLength(j)));
  const pieces = got();
  expect({
    short: longest < 1024 * 1024,
    several: pieces.length > 1,
    last: pieces.map((p) => p["last"] === true).lastIndexOf(true) === pieces.length - 1,
    whole: JSON.parse(pieces.map((p) => p["text"]).join("")),
  }).toEqual({ short: true, several: true, last: true, whole: { id: 1, ok: { names } } });
});

it("a watch says once that it is over, however it ends, and a cancelled call says nothing more", async () => {
  const refusal = { _tag: "invalid", message: "no" };
  const { send, got } = await extension({
    call: () => Effect.never,
    watch: (p) =>
      (p as Message)["of"] === "refused"
        ? Stream.fail(new Refused({ refusal }))
        : Stream.concat(Stream.succeed({ _tag: "live" }), Stream.never),
  });
  got();
  await send(
    { id: 1, watch: true, payload: { of: "refused" } },
    { id: 2, watch: true, payload: {} },
    { id: 3, call: "get", payload: {} },
  );
  await send({ id: 2, cancel: true }, { id: 3, cancel: true }, { id: 4, cancel: true });
  // Free again once over.
  await send({ id: 3, show: "window" });
  expect(got()).toEqual([
    { id: 1, refused: refusal },
    { id: 1, end: true },
    { id: 2, event: { _tag: "live" } },
    { id: 2, end: true },
    { id: 3, ok: {} },
  ]);
});

it("a browser's messages are read however its bytes are cut, and one too long is refused by its length, before it is read", () => {
  const messages = [{ id: 1, text: "Олена 😀" }, { id: 2 }, {}];
  const bytes = Buffer.concat(messages.map((m) => frame(JSON.stringify(m))));
  const got: Array<unknown> = [];
  const read = frameReader((m) => got.push(m));
  const goesOn = [...bytes].map((b) => read(Buffer.from([b])));
  const head = frame("").subarray();
  head.writeUInt32LE(LONGEST_READ + 1);
  expect({ got, goesOn: goesOn.every(Boolean), tooLong: read(head) }).toEqual({
    got: messages,
    goesOn: true,
    tooLong: false,
  });
});
