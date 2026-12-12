// The `bgutils` tool: YouTube's BotGuard, run once on jsdom, then a proof
// minted for each binding Sites asks for (protocol.ts), for as long as the
// integrity token lasts; Sites starts a fresh one before then, so a process
// runs BotGuard once and its leak (bgutil #284) dies with it.  It runs on the
// daemon's own binary in Node mode, as the tool Arroxy builds from this file
// and its pinned packages (scripts/tools/build.ts).
//
// Its requests go through Sites, which makes them on the route and refuses
// the sites Arroxy refuses.  Google's code runs in this process, so this is
// the script's own discipline, not a sandbox.  The interpreter runs in
// jsdom's own realm with the window as its global, as in a browser: every
// window member it reaches is there, whichever its next version reaches,
// and Node's own globals (`process`, its `fetch` and `WebSocket`) are not.
// jsdom loads nothing and runs no page script, and the window's `fetch`,
// XHR and `WebSocket` are refused by functions of the window's own realm.
// What still leads back to Node is what jsdom's own objects and BgUtils'
// callbacks carry across the boundary, which no discipline here closes.
//
// Facts this depends on, checked against BgUtils 4.0.3 and YouTube's home
// page as BgUtils' InnerTube example reads it (2026-11-10): the page calls
// `ytcfg.set({…})` with its config and `window.ytAtN({…})` with the
// challenge, whose `R.bgChallenge` names the program, its global and the
// interpreter's URL; `GenerateIT` on the page's origin takes
// `[requestKey, botguardResponse]` and answers `[integrityToken,
// estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken]`.

import * as readline from "node:readline";
import { BotGuardClient } from "bgutils-js/botguard";
import type { WebPoSignalOutput } from "bgutils-js/shared-types";
import { getHeaders, parseLooseJSON } from "bgutils-js/utils";
import { WebPoMinter } from "bgutils-js/webpo";
import { JSDOM } from "jsdom";
import type { FromMinter, Response, Start, ToMinter } from "./protocol.ts";

// YouTube's web player's key for its integrity token.
const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";

const say = (m: FromMinter) => process.stdout.write(`${JSON.stringify(m)}\n`);
// Whatever else writes to stdout, BotGuard included, goes to stderr.
console.log = console.info = console.debug = console.warn = console.error;

const asked = new Map<number, (r: Response) => void>();
let lastId = 0;
const relay = (
  url: string,
  method: "GET" | "POST",
  headers: Record<string, string>,
  body?: string,
) =>
  new Promise<string>((resolve, reject) => {
    const id = ++lastId;
    asked.set(id, (r) => {
      if ("error" in r) reject(new Error(`${url}: ${r.error}`));
      else if (r.status < 200 || r.status >= 300) reject(new Error(`${url}: HTTP ${r.status}`));
      else resolve(r.body);
    });
    say({ fetch: { id, url, method, headers, ...(body === undefined ? {} : { body }) } });
  });

const botguard = async (start: Start): Promise<{ minter: WebPoMinter; ttl: number }> => {
  const ua = { "user-agent": start.userAgent };
  const page = await relay(start.home, "GET", { ...ua, "accept-language": "en-US,en;q=0.9" });
  const config = /ytcfg\.set\(({.+?})\);/s.exec(page)?.[1];
  const attestation = /window\.ytAtN\(\s*({[\s\S]*?})\s*\)/.exec(page)?.[1];
  if (config === undefined || attestation === undefined)
    throw new Error("no challenge on the page");
  const challenge = parseLooseJSON(attestation)["R"]?.["bgChallenge"];
  const scriptUrl: unknown =
    challenge?.["interpreterUrl"]?.["privateDoNotAccessOrElseTrustedResourceUrlWrappedValue"];
  if (typeof scriptUrl !== "string") throw new Error("no interpreter in the challenge");
  const script = await relay(new URL(scriptUrl, start.home).href, "GET", ua);

  // No `resources`: jsdom loads no subresource at all.  `outside-only`:
  // only what this file evaluates runs, in the window's realm.
  const dom = new JSDOM(
    "<!DOCTYPE html><html lang=en><head><title></title></head><body></body></html>",
    { url: start.home, referrer: start.home, runScripts: "outside-only" },
  );
  const w = dom.window;
  Object.defineProperty(w.navigator, "userAgent", { value: start.userAgent });
  // Made in the window's realm, so none of them leads to Node's.
  const refuse = w.eval(
    '(function () { throw new Error("the minter makes no request of its own"); })',
  ) as () => never;
  Object.assign(w, {
    yt: { config_: w.JSON.parse(config) },
    fetch: refuse,
    WebSocket: refuse,
  });
  w.XMLHttpRequest.prototype.send = refuse;

  w.eval(script);
  const client = await BotGuardClient.create({
    program: challenge["program"],
    globalName: challenge["globalName"],
    globalObject: w,
  });
  const signals: WebPoSignalOutput = [];
  const snapshot = await client.snapshot({ webPoSignalOutput: signals });
  const answer = JSON.parse(
    await relay(
      new URL("/api/jnn/v1/GenerateIT", start.home).href,
      "POST",
      { ...getHeaders(), ...ua },
      JSON.stringify([REQUEST_KEY, snapshot]),
    ),
  ) as unknown;
  if (!Array.isArray(answer) || typeof answer[0] !== "string")
    throw new Error("no integrity token");
  const [integrityToken, ttl, mintRefreshThreshold, websafeFallbackToken] = answer;
  // BgUtils checks the minter and each proof against this realm's
  // `Function` and `Uint8Array`, and BotGuard makes and reads them in the
  // window's: each crosses as a copy made on the side it goes to.  Only a
  // function and a byte array cross; anything else reaches BgUtils as it
  // came, so its own checks refuse it.
  const made = signals[0];
  if (made !== undefined)
    signals[0] = async (token) => {
      const mint = await made(new w.Uint8Array(token));
      if (typeof mint !== "function") return mint;
      return async (binding) => {
        const proof: unknown = await mint(new w.Uint8Array(binding));
        return ArrayBuffer.isView(proof)
          ? new Uint8Array(proof.buffer, proof.byteOffset, proof.byteLength).slice()
          : (proof as Uint8Array | undefined);
      };
    };
  const minter = await WebPoMinter.create(
    { integrityToken, estimatedTtlSecs: ttl, mintRefreshThreshold, websafeFallbackToken },
    signals,
  );
  return { minter, ttl: typeof ttl === "number" && ttl > 0 ? ttl : 0 };
};

let ready: Promise<WebPoMinter> | undefined;
const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  let m: ToMinter;
  try {
    m = JSON.parse(line) as ToMinter;
  } catch {
    return;
  }
  if ("response" in m) asked.get(m.response.id)?.(m.response);
  else if ("start" in m && ready === undefined) {
    ready = botguard(m.start).then(
      ({ minter, ttl }) => {
        say({ ready: { ttl } });
        return minter;
      },
      (e: unknown) => {
        say({ failed: { reason: e instanceof Error ? e.message : String(e) } });
        process.exit(1);
      },
    );
  } else if ("mint" in m) {
    const { id, binding } = m.mint;
    void (ready ?? Promise.reject(new Error("not started")))
      .then((minter) => minter.mintAsWebsafeString(binding))
      .then(
        (proof) => say({ proof: { id, proof } }),
        () => say({ proof: { id } }),
      );
  }
});
lines.on("close", () => process.exit(0));
