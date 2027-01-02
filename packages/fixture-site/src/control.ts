// The fixture site's levers from another process: a running site's `Site`
// behind a loopback port of its own, so a dev scenario, `pnpm dev site` or
// a journey flips the site a dev daemon downloads from without restarting
// it.  The port is not the site's: no request a downloader sends through
// the deny proxy can reach a lever.  Every request carries the token
// `serveControl` made, as `Authorization: Bearer <token>`.
//
//   POST /lever {"lever": <name>, "args": [<string>, …]}
//        200 {"result": …} once pulled; 400 {"error": …} for an unknown
//        lever or arguments it doesn't take, naming what it takes; 500
//        {"error": …} when pulling it broke
//
// `levers` is the one table of them: what each takes, as a person types it,
// and what it does.  Its arguments are strings, so a command line passes
// them through unread.  A lever that acts on one site of the server's
// (site.ts, `SIBLINGS`) takes `--host <host>`, either of that site's hosts,
// anywhere among its arguments; without it, it acts on `HOST`'s.

import { randomBytes, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type * as net from "node:net";
import type { Telegram } from "./telegram.ts";
import { HOST, ownHost, SIBLINGS, type SessionCookie, type Site } from "./site.ts";

export interface Lever {
  readonly usage: string; // its arguments, as a person types them: "", "<item>"
  readonly doc: string; // what it does, in a line
  readonly hosted?: true; // it takes `--host <host>`, which `usage` then names
  // What pulling it answers; throws `Refused` for arguments it doesn't take.
  // `accounts`: the sessions the `sign-in` lever opened, by own host and
  // account (`accountKey`).  `host`: the own host `--host` named, else `HOST`.
  // `telegram`: the stand-in of Telegram beside the site, where there is one.
  readonly pull: (
    site: Site,
    args: ReadonlyArray<string>,
    accounts: Map<string, Array<SessionCookie>>,
    host: string,
    telegram: Telegram | undefined,
  ) => unknown;
}

/** Who writes to the bot by the `telegram` lever. */
const SAM = { id: 5_000_000_001, first_name: "Sam", username: "sam_w" };

const accountKey = (host: string, account: string) => JSON.stringify([host, account]);

// The arguments without `--host <host>`, and the own host it names: `HOST`
// when absent.
const hostIn = (args: ReadonlyArray<string>, hosted: boolean) => {
  const at = args.indexOf("--host");
  if (at === -1) return { rest: args, host: HOST };
  if (!hosted) throw new Refused("takes no --host");
  const named = args[at + 1];
  const host = named === undefined ? undefined : ownHost(named);
  if (host === undefined)
    throw new Refused(
      `--host: one of ${[HOST, ...SIBLINGS.map((s) => s.host)].join(", ")}, or a site's shown host`,
    );
  return { rest: [...args.slice(0, at), ...args.slice(at + 2)], host };
};

/** A lever's refusal: an unknown lever, or arguments it doesn't take. */
export class Refused extends Error {}

const none = (args: ReadonlyArray<string>) => {
  if (args.length > 0) throw new Refused(`takes no arguments: ${args.join(" ")}`);
};

// "on [<retry-after seconds>]" or "off", as `rateLimit` takes it.
const onOff = (args: ReadonlyArray<string>, set: (on: boolean, after?: number) => unknown) => {
  const [on, after] = taking(args, 1, 2);
  if (on === "off") {
    if (after !== undefined) throw new Refused("off takes no seconds");
    return set(false);
  }
  if (on !== "on") throw new Refused("on or off");
  return set(true, after === undefined ? undefined : count(after, "retry-after"));
};

// The arguments, between `min` and `max` of them.
const taking = (args: ReadonlyArray<string>, min: number, max: number) => {
  if (args.length < min) throw new Refused("missing an argument");
  if (args.length > max) throw new Refused(`doesn't take: ${args.slice(max).join(" ")}`);
  return args;
};

// A whole number of at least 0, as typed.
const count = (text: string, what: string) => {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n)) throw new Refused(`${what}: a whole number`);
  return n;
};

// A name as typed: an item's, a list's or an account's, never empty.
const named = (text: string | undefined, what: string) => {
  if (text === undefined || text.trim() === "") throw new Refused(`${what}: empty`);
  return text;
};

// The request path of a file: an item's id names its first format's file,
// and a path starting with "/" names itself, such as /item/video/file/<format>.
const fileOf = (item: string | undefined) => {
  const it = named(item, "item");
  return it.startsWith("/") ? it : `/item/${it}/file`;
};

export const levers: Readonly<Record<string, Lever>> = {
  requests: {
    usage: "",
    doc: "what the site served, oldest first",
    pull: (site, args) => (none(args), site.requests),
  },
  denied: {
    usage: "",
    doc: "the hosts the deny proxy refused: anything here went for the real network",
    pull: (site, args) => (none(args), site.denied),
  },
  "rate-limit": {
    usage: "(on [<retry-after seconds>] | off) [--host <host>]",
    doc: "every item and list request answers 429 Too Many Requests, or no longer does",
    hosted: true,
    pull: (site, args, _, host) => onOff(args, (on, after) => site.rateLimit(on, after, host)),
  },
  allowance: {
    usage: "(on [<until, RFC 3339>] | off) [--host <host>]",
    doc: "every item and list request answers that the downloader's shared allowance is spent, until then when given, or no longer does",
    hosted: true,
    pull: (site, args, _, host) => {
      const [on, until] = taking(args, 1, 2);
      if (on === "off") {
        if (until !== undefined) throw new Refused("off takes no time");
        return site.allowance(false, undefined, host);
      }
      if (on !== "on") throw new Refused("on or off");
      if (until !== undefined && Number.isNaN(Date.parse(until)))
        throw new Refused(`not an RFC 3339 time: ${until}`);
      site.allowance(true, until, host);
    },
  },
  "subtitles-rate-limit": {
    usage: "(on [<retry-after seconds>] | off) [--host <host>]",
    doc: "the same for subtitle requests alone, as YouTube limits them apart",
    hosted: true,
    pull: (site, args, _, host) =>
      onOff(args, (on, after) => site.rateLimitSubtitles(on, after, host)),
  },
  silent: {
    usage: "(on | off) [--host <host>]",
    doc: "every connection to the host closes unanswered, as when the network is down, or no longer does",
    hosted: true,
    pull: (site, args, _, host) => {
      const [on] = taking(args, 1, 1);
      if (on !== "on" && on !== "off") throw new Refused("on or off");
      site.silence(on === "on", host);
    },
  },
  sponsorblock: {
    usage: "answers | none | down",
    doc: "SponsorBlock answers with its segments, as having none, or as down",
    pull: (site, args) => {
      const [mode] = taking(args, 1, 1);
      if (mode !== "answers" && mode !== "none" && mode !== "down")
        throw new Refused("answers, none or down");
      site.sponsorBlock(mode);
    },
  },
  lrclib: {
    usage: "answers | none | down",
    doc: "lrclib.net answers with the songs it knows, as knowing none, or as down",
    pull: (site, args) => {
      const [mode] = taking(args, 1, 1);
      if (mode !== "answers" && mode !== "none" && mode !== "down")
        throw new Refused("answers, none or down");
      site.lrclib(mode);
    },
  },
  telegram: {
    usage: "(key | new-key | says <text> | stops | messages | taken (on | off))",
    doc: "the stand-in of Telegram: gives the bot's key, or makes another; Sam writes to the bot, or stops it; what it wrote to him; and another program takes its messages",
    pull: (_site, args, _accounts, _host, telegram) => {
      if (telegram === undefined) throw new Refused("no Telegram runs beside this site");
      const sam = telegram.person(SAM);
      const [what, said] = taking(args, 1, 2);
      switch (what) {
        case "key":
          return telegram.key();
        case "new-key":
          return telegram.newKey();
        case "says":
          return sam.says(named(said, "text"));
        case "stops":
          return sam.stops();
        case "messages":
          return sam.messages().map((m) => m.text);
        case "taken":
          if (said !== "on" && said !== "off") throw new Refused("taken: on or off");
          return telegram.trouble(said === "on" ? "webhook" : "none");
        default:
          throw new Refused("one of those");
      }
    },
  },
  "feedback-received": {
    usage: "",
    doc: "the reports the stand-in feedback intake stored, as the JSON bodies it received",
    pull: (site, args) => (none(args), site.feedback),
  },
  "feedback-images": {
    usage: "",
    doc: "the screenshots the stand-in feedback intake stored, each as {report, image, bytes (base64)}",
    pull: (site, args) => (none(args), site.feedbackImages),
  },
  "feedback-intake": {
    usage: "stores | limits [<retry-after seconds>] | full | down",
    doc: "the feedback intake stores each report (the default), answers 429, refuses screenshots only (full, 507) or is down (503)",
    pull: (site, args) => {
      const [mode, after] = taking(args, 1, 2);
      if (mode !== "stores" && mode !== "limits" && mode !== "full" && mode !== "down")
        throw new Refused("stores, limits, full or down");
      if (after !== undefined && mode !== "limits") throw new Refused(`${mode} takes no seconds`);
      site.feedbackIntake(mode, after === undefined ? undefined : count(after, "retry-after"));
    },
  },
  release: {
    usage: "<item or list>",
    doc: "answers the held lookups of an item, or later pages of a list, that stall, and later ones at once",
    pull: (site, args) => site.release(named(taking(args, 1, 1)[0], "item or list")),
  },
  stall: {
    usage: "<item or path> [<at bytes>]",
    doc: "the file's next request sends its first bytes, 1024 unless given, then nothing until unstall; the core gives it up after a minute",
    pull: (site, args) => {
      const [item, at] = taking(args, 1, 2);
      site.misbehave(fileOf(item), {
        _tag: "stall",
        at: at === undefined ? 1024 : count(at, "at"),
      });
    },
  },
  trickle: {
    usage: "<item or path>",
    doc: "the file's next request sends its first 1024 bytes, then one more every 10 seconds until unstall, so its download goes on running",
    pull: (site, args) =>
      site.misbehave(fileOf(taking(args, 1, 1)[0]), { _tag: "stall", at: 1024, trickle: true }),
  },
  unstall: {
    usage: "<item or path>",
    doc: "lets the file's stalled request send the rest; one still to come isn't stalled",
    pull: (site, args) => site.unstall(fileOf(taking(args, 1, 1)[0])),
  },
  drop: {
    usage: "<item or path> <at bytes>",
    doc: "the file's next request sends its first bytes, then the connection closes",
    pull: (site, args) => {
      const [item, at] = taking(args, 2, 2);
      site.misbehave(fileOf(item), { _tag: "drop", at: count(at!, "at") });
    },
  },
  "ignore-range": {
    usage: "<item or path>",
    doc: "every request for the file gets it whole, whatever range it asks for",
    pull: (site, args) => site.misbehave(fileOf(taking(args, 1, 1)[0]), { _tag: "ignore_range" }),
  },
  behave: {
    usage: "<item or path>",
    doc: "the file's next requests get it as it is; a stall already met stays until unstall",
    pull: (site, args) => site.behave(fileOf(taking(args, 1, 1)[0])),
  },
  "edit-list": {
    usage: "<list> insert <item>… | remove <item or list> | rename <title>",
    doc: "changes a list from its next page on, as its owner does",
    pull: (site, args) => {
      const [list, how, ...rest] = taking(args, 3, Infinity);
      named(list, "list");
      const edit =
        how === "insert"
          ? { _tag: "insert" as const, entries: rest.map((item) => ({ item })) }
          : how === "remove" && rest.length === 1
            ? { _tag: "remove" as const, id: rest[0]! }
            : how === "rename"
              ? { _tag: "rename" as const, title: rest.join(" ") }
              : undefined;
      if (edit === undefined)
        throw new Refused("insert <item>…, remove <item or list> or rename <title>");
      try {
        site.editList(list!, edit);
      } catch (e) {
        throw new Refused((e as Error).message);
      }
    },
  },
  "sign-in": {
    usage: "<account> [--host <host>]",
    doc: "signs in to an account at the site, as a browser does, answering its session cookie",
    hosted: true,
    pull: (site, args, accounts, host) => {
      const account = named(taking(args, 1, 1)[0], "account");
      const cookie = site.signIn(account, host);
      const key = accountKey(host, account);
      accounts.set(key, [...(accounts.get(key) ?? []), cookie]);
      return cookie;
    },
  },
  "sign-out": {
    usage: "<account> [--host <host>]",
    doc: "ends every session of the account at the site, as its owner signing out everywhere",
    hosted: true,
    pull: (site, args, accounts, host) => {
      const account = named(taking(args, 1, 1)[0], "account");
      const key = accountKey(host, account);
      for (const cookie of accounts.get(key) ?? []) site.signOut(cookie);
      accounts.delete(key);
    },
  },
};

const json = (res: http.ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

const body = (req: http.IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

/** Where `serveControl` serves a site's levers, and how it stops. */
export interface Control {
  readonly url: string; // http://127.0.0.1:<port>
  readonly token: string;
  readonly close: () => Promise<void>;
}

/** Serves `site`'s levers on a loopback port of their own, for `controlClient`. */
export const serveControl = async (site: Site, telegram?: Telegram): Promise<Control> => {
  const accounts = new Map<string, Array<SessionCookie>>();
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from(`Bearer ${token}`);
  const server = http.createServer((req, res) => {
    const given = Buffer.from(req.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      json(res, 401, { error: "no token" });
      return;
    }
    if (req.method !== "POST" || req.url !== "/lever") {
      json(res, 404, { error: "POST /lever" });
      return;
    }
    body(req).then(
      (text) => {
        let asked: { lever?: unknown; args?: unknown };
        try {
          asked = JSON.parse(text) as typeof asked;
        } catch {
          json(res, 400, { error: "not JSON" });
          return;
        }
        const lever = typeof asked.lever === "string" ? levers[asked.lever] : undefined;
        if (lever === undefined) {
          json(res, 400, {
            error: `no lever ${String(asked.lever)}; levers: ${Object.keys(levers).join(", ")}`,
          });
          return;
        }
        const args = asked.args ?? [];
        if (!Array.isArray(args) || !args.every((a) => typeof a === "string")) {
          json(res, 400, { error: "args: a list of strings" });
          return;
        }
        try {
          const { rest, host } = hostIn(args, lever.hosted === true);
          json(res, 200, { result: lever.pull(site, rest, accounts, host, telegram) ?? null });
        } catch (e) {
          if (e instanceof Refused)
            json(res, 400, { error: `${String(asked.lever)} ${lever.usage}: ${e.message}`.trim() });
          // A lever that breaks answers so, rather than ending the site.
          else json(res, 500, { error: String(e) });
        }
      },
      () => res.destroy(),
    );
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port));
  });
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};

/** Pulls levers of the site `serveControl` serves at `url`. */
export const controlClient =
  (url: string, token: string) =>
  async (lever: string, ...args: ReadonlyArray<string>): Promise<unknown> => {
    const res = await fetch(`${url}/lever`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ lever, args }),
    });
    const answer = (await res.json()) as { result?: unknown; error?: string };
    if (res.status === 400) throw new Refused(answer.error);
    if (!res.ok)
      throw new Error(`the fixture site's levers answered ${res.status}: ${answer.error}`);
    return answer.result;
  };
