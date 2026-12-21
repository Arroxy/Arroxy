// The fixture site's levers as `pnpm dev site` and a journey pull them:
// over the control port, onto a real fixture site, each checked by what the
// site then answers a downloader, as its usage line promises.

import * as http from "node:http";
import * as net from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type Control, controlClient, Refused, serveControl } from "@arroxy/fixture-site/control";
import * as fixture from "@arroxy/fixture-site/site";

let site: fixture.Site;
let control: Control;
let pull: ReturnType<typeof controlClient>;
beforeAll(async () => {
  site = await fixture.start([
    ...["file", "song", "q001", "q002", "q003"].map((id) => fixture.item(id)),
    { ...fixture.item("members"), signIn: true },
  ]);
  control = await serveControl(site);
  pull = controlClient(control.url, control.token);
});
afterAll(async () => {
  await control.close();
  await site.close();
});
// c.fixture.test
const D = fixture.SIBLINGS[2]!;
beforeEach(async () => {
  await pull("rate-limit", "off");
  for (const s of fixture.SIBLINGS) {
    await pull("rate-limit", "off", "--host", s.host);
    await pull("silent", "off", "--host", s.host);
  }
});

// A request through the site's proxy, as a downloader sends it, to `host`.
const request = (path: string, headers: http.OutgoingHttpHeaders = {}, host = fixture.HOST) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const proxy = new URL(site.proxy);
    http
      .get(
        {
          host: proxy.hostname,
          port: proxy.port,
          path: new URL(path, fixture.link("x", host)).href,
          headers,
        },
        resolve,
      )
      .on("error", reject);
  });

// How many bytes a response sent in all, once it closes, and whether it
// ended whole.
const closed = (res: http.IncomingMessage) =>
  new Promise<{ readonly bytes: number; readonly whole: boolean }>((resolve) => {
    let n = 0;
    res.on("data", (chunk: Buffer) => void (n += chunk.length));
    res.on("error", () => {});
    res.on("close", () => resolve({ bytes: n, whole: res.complete }));
  });

it("behave: the file's next requests get it as it is again", async () => {
  await pull("drop", "song", "100");
  await pull("behave", "song");
  expect(await closed(await request("/item/song/file"))).toEqual({
    bytes: 256 * 1024,
    whole: true,
  });
});

// What the proxy answers a CONNECT to `host`: its status line, or nothing
// once it closes the connection unanswered.
const tunnel = (host: string) =>
  new Promise<string>((resolve, reject) => {
    const proxy = new URL(site.proxy);
    let said = "";
    const socket = net.connect(Number(proxy.port), proxy.hostname, () =>
      socket.write(`CONNECT ${host}:80 HTTP/1.1\r\nHost: ${host}:80\r\n\r\n`),
    );
    socket.on("data", (chunk: Buffer) => {
      said += chunk.toString("latin1");
      if (said.includes("\r\n")) {
        socket.destroy();
        resolve(said.split("\r\n")[0]!);
      }
    });
    socket.on("close", () => resolve(said));
    socket.on("error", reject);
  });

it("silent on closes the host's connections unanswered, tunnels and plain requests alike, while other hosts answer, and off answers again", async () => {
  await pull("silent", "on", "--host", D.host);
  expect(await tunnel(D.host)).toBe("");
  expect(await tunnel(D.shown)).toBe("");
  await expect(request("/item/file", {}, D.host)).rejects.toThrow("socket hang up");
  expect(await tunnel(fixture.HOST)).toBe("HTTP/1.1 200 Connection Established");
  await pull("silent", "off", "--host", D.host);
  expect(await tunnel(D.host)).toBe("HTTP/1.1 200 Connection Established");
  const res = await request("/item/file", {}, D.host);
  res.resume();
  expect(res.statusCode).toBe(200);
});

it("sign-in --host signs in at that site alone", async () => {
  const cookie = (await pull("sign-in", "bob", "--host", D.host)) as fixture.SessionCookie;
  expect(cookie.domain).toBe(`.${D.host}`);
  const members = async (host: string) => {
    const res = await request("/item/members", { cookie: `${cookie.name}=${cookie.value}` }, host);
    res.resume();
    return res.statusCode;
  };
  expect(await members(D.host)).toBe(200);
  expect(await members(fixture.HOST)).toBe(403);
  await pull("sign-out", "bob", "--host", D.host);
  expect(await members(D.host)).toBe(403);
});

it.each([
  [["nope"], "no lever nope"],
  [["rate-limit", "on", "--host", "example.com"], "--host: one of fixture.test, b.fixture.test"],
  [["rate-limit", "on", "--host"], "--host: one of"],
  [["stall", "song", "--host", "c.fixture.test"], "takes no --host"],
  [["silent", "maybe"], "on or off"],
  [["silent"], "missing"],
  [["rate-limit"], "missing"],
  [["requests", "all"], "takes no arguments"],
  [["rate-limit", "maybe"], "on or off"],
  [["rate-limit", "off", "5"], "off takes no seconds"],
  [["rate-limit", "on", "soon"], "a whole number"],
  [["rate-limit", "on", "60", "70"], "doesn't take: 70"],
  [["stall"], "missing"],
  [["stall", ""], "item: empty"],
  [["stall", "song", "-1"], "a whole number"],
  [["drop", "song"], "missing"],
  [["edit-list", "playlist", "move", "song"], "insert <item>…, remove <item or list> or rename"],
  [["sign-in", " "], "account: empty"],
  [["feedback-intake", "maybe"], "stores, limits, full or down"],
  [["feedback-intake", "stores", "5"], "takes no seconds"],
  [["feedback-intake", "limits", "soon"], "a whole number"],
  [["feedback-received", "all"], "takes no arguments"],
])("%j is refused, saying %j", async (typed, says) => {
  const [lever, ...args] = typed as [string, ...Array<string>];
  const refused = await pull(lever, ...args).catch((e: unknown) => e);
  expect(refused).toBeInstanceOf(Refused);
  expect((refused as Error).message).toContain(says);
});

// A report as the core sends one: JSON with the intake's marker, through the proxy.
const report = (body: string, marked = true) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const proxy = new URL(site.proxy);
    const req = http.request(
      {
        method: "POST",
        host: proxy.hostname,
        port: proxy.port,
        path: "http://fixture.test/feedback",
        headers: {
          "content-type": "application/json",
          ...(marked ? { "x-arroxy-upload": "feedback-v1" } : {}),
        },
      },
      resolve,
    );
    req.on("error", reject).end(body);
  });

// A screenshot as the core sends one (hand-written, modeled on the intake's
// README "Screenshots"): `image/webp`, the marker, the report's id and the
// image's number, to the report's address plus `/image`.
const image = (body: Buffer, headers: Record<string, string> = {}) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const proxy = new URL(site.proxy);
    const req = http.request(
      {
        method: "POST",
        host: proxy.hostname,
        port: proxy.port,
        path: "http://fixture.test/feedback/image",
        headers: {
          "content-type": "image/webp",
          "x-arroxy-upload": "feedback-v1",
          "x-arroxy-report": "9d0c1c9e-5b57-4f43-9f6a-2d3b4c5d6e7f",
          "x-arroxy-image": "1",
          ...headers,
        },
      },
      resolve,
    );
    req.on("error", reject).end(body);
  });
const webp = (...chunks: Array<[string, Buffer]>) => {
  const body = Buffer.concat(
    chunks.map(([tag, data]) => {
      const head = Buffer.alloc(8);
      head.write(tag, 0, "latin1");
      head.writeUInt32LE(data.length, 4);
      return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
    }),
  );
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return Buffer.concat([head, body]);
};

it("the feedback intake stores a still WebP screenshot under its report, refuses one with metadata, a wrong type or a bad number, and lists what it stored", async () => {
  await pull("feedback-intake", "stores");
  const good = webp(["VP8L", Buffer.alloc(12)]);
  const stored = await image(good);
  expect(stored.statusCode).toBe(201);
  stored.resume();
  const withProfile = await image(
    webp(["VP8X", Buffer.alloc(10)], ["ICCP", Buffer.alloc(4)], ["VP8L", Buffer.alloc(12)]),
  );
  expect(withProfile.statusCode).toBe(415);
  withProfile.resume();
  const wrongType = await image(good, { "content-type": "image/png" });
  expect(wrongType.statusCode).toBe(415);
  wrongType.resume();
  const badNumber = await image(good, { "x-arroxy-image": "4" });
  expect(badNumber.statusCode).toBe(400);
  badNumber.resume();
  // `full` refuses screenshots alone: the report still goes in.
  await pull("feedback-intake", "full");
  const full = await image(good);
  expect(full.statusCode).toBe(507);
  full.resume();
  const reported = await report('{"message":"five"}');
  expect(reported.statusCode).toBe(201);
  reported.resume();
  await pull("feedback-intake", "stores");
  expect(await pull("feedback-images")).toEqual([
    {
      report: "9d0c1c9e-5b57-4f43-9f6a-2d3b4c5d6e7f",
      image: 1,
      bytes: good.toString("base64"),
    },
  ]);
});
