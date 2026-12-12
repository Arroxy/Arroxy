// Fake X servers on a socket in a temporary folder, hand-written from the X11
// protocol's setup and QueryExtension replies, as XWayland on GNOME 50 and
// Xvfb gave them (2026-12-02, Ubuntu 26.04 arm64): the setup reply is 8 bytes
// of header and what its length names; QueryExtension's reply is 32 bytes whose
// byte 8 is whether the extension is present.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { xwaylandAt } from "../src/xserver.ts";

const folders: string[] = [];
const servers: net.Server[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const s of servers.splice(0)) s.close();
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
});
const folder = () => {
  const f = fs.mkdtempSync(path.join(os.tmpdir(), "xserver-"));
  folders.push(f);
  return f;
};

/** An Xauthority file of entries: [display number, cookie in hex]. */
const authority = (dir: string, entries: ReadonlyArray<readonly [string, string]>) => {
  const field = (s: Buffer) => Buffer.concat([Buffer.from([s.length >> 8, s.length & 255]), s]);
  const file = path.join(dir, "Xauthority");
  fs.writeFileSync(
    file,
    Buffer.concat(
      entries.flatMap(([n, cookie]) => [
        Buffer.from([1, 0]),
        field(Buffer.from("host")),
        field(Buffer.from(n)),
        field(Buffer.from("MIT-MAGIC-COOKIE-1")),
        field(Buffer.from(cookie, "hex")),
      ]),
    ),
  );
  return file;
};

/** Where a fake server at display `number` listens: a named pipe on Windows, which has no socket files. */
const where = (dir: string, number: string) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\${path.basename(dir)}-X${number}`
    : path.join(dir, `X${number}`);
/** What `xwaylandAt` is given to find them. */
const at = (dir: string) => (number: string) => [where(dir, number)];

interface Fake {
  /** The cookie the setup must carry, as hex; any if none. */
  readonly cookie?: string;
  /** What QueryExtension answers. */
  readonly present?: boolean;
  /** Answers QueryExtension with an Error (first byte 0) instead of a reply. */
  readonly error?: true;
  /** Sends the setup reply in two writes. */
  readonly split?: true;
  /** Filled with each cookie received, as hex, and each extension asked for. */
  readonly got?: string[];
  readonly asked?: string[];
  /** Listens on the abstract socket of the same path, as Linux X servers do, instead of the file. */
  readonly abstract?: true;
}

/** A server at display `number`: accepts a setup with the cookie it wants, then answers a query. */
const server = async (dir: string, number: string, o: Fake) => {
  const s = net.createServer((c) => {
    let setup = true;
    c.on("data", (d) => {
      if (setup) {
        setup = false;
        const name = d.readUInt16LE(6);
        const data = d.readUInt16LE(8);
        const start = 12 + name + ((4 - (name % 4)) % 4);
        const got = d.subarray(start, start + data).toString("hex");
        o.got?.push(got);
        if (o.cookie !== undefined && got !== o.cookie) return c.end(Buffer.alloc(8));
        // Success, with a setup of three 4-byte words after the header.
        const reply = Buffer.from([1, 0, 11, 0, 0, 0, 3, 0, ...Buffer.alloc(12)]);
        if (o.split === undefined) return c.write(reply);
        return c.write(reply.subarray(0, 5), () => setImmediate(() => c.write(reply.subarray(5))));
      }
      const n = d.readUInt16LE(4);
      o.asked?.push(d.subarray(8, 8 + n).toString());
      const reply = Buffer.alloc(32);
      reply[0] = o.error === undefined ? 1 : 0;
      reply[8] = o.present === true ? 1 : 0;
      c.write(reply);
    });
  });
  servers.push(s);
  const at = where(dir, number);
  await new Promise<void>((r) => s.listen(o.abstract === undefined ? at : `\0${at}`, r));
};

it("says whether the X server of the display has the XWAYLAND extension, as it answers a query for it", async () => {
  const dir = folder();
  const asked: string[] = [];
  await server(dir, "0", { present: true, asked });
  await server(dir, "1", { present: false });
  const auth = authority(dir, []);
  expect(await xwaylandAt(":0", auth, at(dir))).toBe(true);
  expect(asked).toEqual(["XWAYLAND"]);
  expect(await xwaylandAt(":1.0", auth, at(dir))).toBe(false);
  expect(await xwaylandAt("unix:0", auth, at(dir))).toBe(true);
});

it("reads a setup reply and a query's answer that come in pieces", async () => {
  const dir = folder();
  await server(dir, "0", { present: true, split: true });
  expect(await xwaylandAt(":0", authority(dir, []), at(dir))).toBe(true);
});

it.runIf(process.platform === "linux")(
  "asks the abstract socket a Linux X server listens on, where the folder has none",
  async () => {
    const dir = folder();
    await server(dir, "4", { present: true, abstract: true });
    expect(await xwaylandAt(":4", authority(dir, []), (n) => [`\0${where(dir, n)}`])).toBe(true);
  },
);

it("gives the server its display's cookie, or the one an entry for every display holds, and no other display's", async () => {
  const dir = folder();
  const got: string[] = [];
  await server(dir, "1", { present: true, got });
  const one = "bb".repeat(16);
  const other = "aa".repeat(16);
  const every = "cc".repeat(16);
  await xwaylandAt(
    ":1",
    authority(dir, [
      ["0", other],
      ["1", one],
    ]),
    at(dir),
  );
  await xwaylandAt(":1", authority(dir, [["0", other]]), at(dir));
  await xwaylandAt(
    ":1",
    authority(dir, [
      ["0", other],
      ["", every],
    ]),
    at(dir),
  );
  await xwaylandAt(":1", path.join(dir, "no-such-file"), at(dir));
  expect(got).toEqual([one, "", every, ""]);
});

it("can't say where the display is on another machine, has no socket, is refused or answers with an error", async () => {
  const dir = folder();
  const auth = authority(dir, []);
  expect(await xwaylandAt("host:0", auth, at(dir))).toBeUndefined();
  expect(await xwaylandAt(undefined, auth, at(dir))).toBeUndefined();
  expect(await xwaylandAt(":9", auth, at(dir))).toBeUndefined();
  expect(await xwaylandAt(":0", undefined, at(dir))).toBeUndefined();
  await server(dir, "2", { cookie: "cc".repeat(16), present: true });
  expect(await xwaylandAt(":2", auth, at(dir))).toBeUndefined();
  await server(dir, "5", { present: true, error: true });
  expect(await xwaylandAt(":5", auth, at(dir))).toBeUndefined();
});

it("can't say where the server doesn't answer within the time it is given", async () => {
  const dir = folder();
  const connected = Promise.withResolvers<void>();
  const silent = net.createServer(() => connected.resolve());
  servers.push(silent);
  await new Promise<void>((r) => silent.listen(where(dir, "3"), r));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const answer = xwaylandAt(":3", authority(dir, []), at(dir), 2000);
  await connected.promise;
  vi.advanceTimersByTime(2000);
  expect(await answer).toBeUndefined();
});
