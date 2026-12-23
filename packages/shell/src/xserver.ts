// What the X server this app draws on is.  Electron on X11 inside a Wayland
// session is XWayland, and nothing the app is given says so: a Flatpak that
// forces `XDG_SESSION_TYPE=x11`, or one whose session says nothing, looks like
// plain X11.  The server says it: XWayland answers a query for its `XWAYLAND`
// extension and no other X server has it.

import * as fs from "node:fs";
import * as net from "node:net";

const COOKIE = "MIT-MAGIC-COOKIE-1";
const QUERY_EXTENSION = 98;
const pad = (n: number) => (4 - (n % 4)) % 4;

/**
 * The cookie `file` holds for display `number`, or for every display (an
 * entry with no number); none if it holds none.  Entries: family, then
 * address, display number, name and data, each a length and its bytes.
 */
export const cookieFor = (file: string, number: string): Buffer | undefined => {
  let b: Buffer;
  try {
    b = fs.readFileSync(file);
  } catch {
    return undefined;
  }
  const found: Array<{ readonly number: string; readonly data: Buffer }> = [];
  let o = 0;
  const field = () => {
    const n = b.readUInt16BE(o);
    if (o + 2 + n > b.length) throw new RangeError("entry cut short");
    const s = b.subarray(o + 2, o + 2 + n);
    o += 2 + n;
    return s;
  };
  try {
    while (o < b.length) {
      o += 2;
      field();
      const display = field().toString();
      const name = field().toString();
      const data = Buffer.from(field());
      if (name === COOKIE) found.push({ number: display, data });
    }
  } catch {
    // A file cut short holds the entries before the cut.
  }
  return (found.find((e) => e.number === number) ?? found.find((e) => e.number === ""))?.data;
};

/** The number of the local display `display` names; none for one on another machine. */
export const displayNumber = (display: string | undefined): string | undefined =>
  /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display ?? "")?.[1];

/** Where a local display's server listens: an abstract socket and one in `/tmp/.X11-unix`, as Xlib tries them in that order. */
export const socketsOf = (number: string): ReadonlyArray<string> => [
  `\0/tmp/.X11-unix/X${number}`,
  `/tmp/.X11-unix/X${number}`,
];

/** Connects to the first of `paths` that answers; none if none does. */
const reach = (paths: ReadonlyArray<string>, then: (s: net.Socket) => void, fail: () => void) => {
  const [path, ...rest] = paths;
  if (path === undefined) return fail();
  const socket = net.connect(path);
  socket.once("connect", () => {
    socket.removeAllListeners("error");
    then(socket);
  });
  socket.once("error", () => reach(rest, then, fail));
};

/**
 * Whether the X server `display` names is XWayland: true or false as the
 * server answers, and undefined where it can't be asked: a display on
 * another machine, no socket, a server that refuses the app, or no answer
 * within `ms`.  `authority` is the file of cookies the server expects
 * (`XAUTHORITY`, else `~/.Xauthority`).  `sockets` names where a local
 * display's server listens, which a test sets.
 */
export const xwaylandAt = (
  display: string | undefined,
  authority: string | undefined,
  sockets: (number: string) => ReadonlyArray<string> = socketsOf,
  ms = 2000,
): Promise<boolean | undefined> =>
  new Promise((resolve) => {
    const number = displayNumber(display);
    if (number === undefined || authority === undefined) return resolve(undefined);
    const cookie = cookieFor(authority, number);
    let socket: net.Socket | undefined;
    const done = (answer: boolean | undefined) => {
      clearTimeout(timer);
      socket?.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => done(undefined), ms);
    reach(
      sockets(number),
      (s) => {
        socket = s;
        let seen = Buffer.alloc(0);
        let asked = false;
        s.on("error", () => done(undefined));
        s.on("close", () => done(undefined));
        const name = Buffer.from(cookie === undefined ? "" : COOKIE);
        const data = cookie ?? Buffer.alloc(0);
        const setup = Buffer.alloc(
          12 + name.length + pad(name.length) + data.length + pad(data.length),
        );
        setup.write("l", 0);
        setup.writeUInt16LE(11, 2);
        setup.writeUInt16LE(name.length, 6);
        setup.writeUInt16LE(data.length, 8);
        name.copy(setup, 12);
        data.copy(setup, 12 + name.length + pad(name.length));
        s.write(setup);
        s.on("data", (d) => {
          seen = Buffer.concat([seen, d]);
          if (!asked) {
            if (seen.length < 8) return;
            // 1: the server accepted the app; the rest of its setup follows.
            if (seen[0] !== 1) return done(undefined);
            const total = 8 + seen.readUInt16LE(6) * 4;
            if (seen.length < total) return;
            seen = seen.subarray(total);
            asked = true;
            const extension = Buffer.from("XWAYLAND");
            const request = Buffer.alloc(8 + extension.length);
            request[0] = QUERY_EXTENSION;
            request.writeUInt16LE(request.length / 4, 2);
            request.writeUInt16LE(extension.length, 4);
            extension.copy(request, 8);
            s.write(request);
          }
          if (asked && seen.length >= 32) done(seen[0] === 1 ? seen[8] === 1 : undefined);
        });
      },
      () => done(undefined),
    );
  });
