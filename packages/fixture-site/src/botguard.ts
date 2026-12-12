// The fixture site's BotGuard, hand-written, modeled on what BgUtils 4.0.3
// reads and calls (its InnerTube example and `BotGuardClient`): a home page
// at `/botguard/` that calls `ytcfg.set` and `window.ytAtN` with a
// challenge, the interpreter the challenge names, which defines the VM's
// global with its `a` setup function, and `GenerateIT` on the same origin.
// None of it is YouTube's.  The interpreter checks that it runs on a DOM
// and, as YouTube's needed on 2026-11-14, that its global object can hold
// a listener: YouTube's adds one whose handler calls `removeEventListener`
// on that global, which threw "M.removeEventListener is not a function" on
// a global without one, and its GenerateIT then answered
// `[null,43200,null,<fallback>]`, no integrity token.  Here a listener the
// interpreter adds on its global removes itself through the global when
// dispatched; when that throws or never runs, GenerateIT answers the same
// way.  As in a browser, where everything BotGuard meets is of its own
// realm, its minter takes only its own realm's `Uint8Array` and hands back
// its own realm's bytes and functions, which BgUtils checks against Node's:
// so a minter that runs it in another realm must copy each one across.  A
// proof spells out what made it, so a test reads from it that the minter
// ran, on jsdom, with the user agent its requests went out as:
// `<integrity token>|navigator=<navigator.userAgent>|<binding>`, the
// integrity token being `ua=<the GenerateIT request's user agent>`.

import type * as http from "node:http";

export const BOTGUARD_HOME = "/botguard/";
const INTERPRETER = "/botguard/interpreter.js";
const GENERATE_IT = "/api/jnn/v1/GenerateIT";
// YouTube's web player's request key, which the minter sends.
const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
export const BOTGUARD_TTL = 3600;

const page = `<!DOCTYPE html><html><head><script>
ytcfg.set({"INNERTUBE_CONTEXT":{"client":{"clientName":"WEB"}},"EVENT_ID":"fixture"});
</script></head><body><script>
window.ytAtN({R: {bgChallenge: {program: 'fixture-program', globalName: 'fixtureBotGuard',
  interpreterUrl: {privateDoNotAccessOrElseTrustedResourceUrlWrappedValue: '//fixture.test${INTERPRETER}'}}}});
</script></body></html>`;

const interpreter = `globalThis.fixtureBotGuard = {
  a(program, setup) {
    if (program !== "fixture-program") throw new Error("unknown program");
    if (typeof document.createElement !== "function") throw new Error("no DOM");
    let heard = false;
    try {
      const h = () => {
        globalThis.removeEventListener("fixture", h);
        heard = true;
      };
      globalThis.addEventListener("fixture", h);
      globalThis.dispatchEvent(new Event("fixture"));
    } catch {}
    const snapshot = heard ? "fixture-snapshot" : "fixture-snapshot-no-window";
    const text = (u) => {
      if (!(u instanceof Uint8Array)) throw new Error("not this realm's bytes");
      return new TextDecoder().decode(u);
    };
    setup((done, args) => {
      const signals = args[2];
      signals[0] = async (integrity) => {
        const token = text(integrity);
        // Uint8Array.from: bytes of this realm, whatever TextEncoder returns.
        return async (binding) => Uint8Array.from(new TextEncoder().encode(
          token + "|navigator=" + navigator.userAgent + "|" + text(binding)));
      };
      done(snapshot);
    }, () => {}, () => {}, () => {});
    return [() => snapshot];
  },
};`;

const bodyOf = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

// Answers the request when it is one of BotGuard's; false otherwise.
export const botguard = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
): boolean => {
  if (pathname === BOTGUARD_HOME && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    return true;
  }
  if (pathname === INTERPRETER && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/javascript" }).end(interpreter);
    return true;
  }
  if (pathname === GENERATE_IT && req.method === "POST") {
    void bodyOf(req).then((body) => {
      const json = { "content-type": "application/json+protobuf" };
      if (body === JSON.stringify([REQUEST_KEY, "fixture-snapshot-no-window"])) {
        res
          .writeHead(200, json)
          .end(JSON.stringify([null, BOTGUARD_TTL, null, "fixture-fallback"]));
        return;
      }
      if (body !== JSON.stringify([REQUEST_KEY, "fixture-snapshot"])) {
        res.writeHead(400).end();
        return;
      }
      const token = Buffer.from(`ua=${req.headers["user-agent"] ?? ""}`).toString("base64");
      res
        .writeHead(200, json)
        .end(JSON.stringify([token, BOTGUARD_TTL, BOTGUARD_TTL / 2, "fixture-fallback"]));
    });
    return true;
  }
  return false;
};
