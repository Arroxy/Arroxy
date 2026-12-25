// The sites that ask for client hints, for comparing Explore with stock
// Chromium: each scenario is a few pages that ask in the ways a real site
// does (Accept-CH, Critical-CH, Permissions-Policy), load subresources,
// frames and a worker, and move on once each load has finished. The server
// logs every request it receives with its headers in wire order, so one run
// in Chrome for Testing (`chromium-hints.json`) and one in Explore are
// compared by what each request carried.
//
// A scenario is served on a port of its own, so each one is a new origin
// for Chromium, which remembers what an origin asked. Its hosts are loopback
// names that are sites of their own, and potentially trustworthy, so hints go
// to them over plain HTTP: `a` = 127.0.0.1, `b` = localhost, `c` = 127.0.0.2,
// `d` = 127.0.0.3. Where they are no address of the computer (macOS), add
// them first: `sudo ifconfig lo0 alias 127.0.0.2 up`, and the same for .3
// (scripts/ci-prepare.sh does it on CI's macOS runner).

import http from "node:http";
import net, { type AddressInfo } from "node:net";

/** The hints Chromium sends when asked, each as its header carries it. */
export const askable = [
  "Sec-CH-UA",
  "Sec-CH-UA-Mobile",
  "Sec-CH-UA-Platform",
  "Sec-CH-UA-Arch",
  "Sec-CH-UA-Bitness",
  "Sec-CH-UA-Full-Version",
  "Sec-CH-UA-Full-Version-List",
  "Sec-CH-UA-Model",
  "Sec-CH-UA-Platform-Version",
  "Sec-CH-UA-WoW64",
  "Sec-CH-UA-Form-Factors",
  "Sec-CH-Prefers-Color-Scheme",
  "Sec-CH-Device-Memory",
  "Sec-CH-Viewport-Width",
  "Sec-CH-DPR",
];
const all = askable.join(", ");

export type Host = "a" | "b" | "c" | "d";
export const hostName: Record<Host, string> = {
  a: "127.0.0.1",
  b: "localhost",
  c: "127.0.0.2",
  d: "127.0.0.3",
};

export interface Seen {
  readonly host: string;
  readonly path: string;
  /** `Sec-Fetch-Dest`. */
  readonly dest: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The header names as they came, in order. */
  readonly names: ReadonlyArray<string>;
}

// A page's steps, as its script runs them one after the other.
const steps = `
const frame = (src) => new Promise((r) => { const f = document.createElement("iframe"); f.onload = r; f.src = src; document.body.append(f); });
// A frame whose page runs steps of its own says when they are done.
const signalled = (src) => new Promise((r) => { const f = document.createElement("iframe"); addEventListener("message", (e) => { if (e.source === f.contentWindow) r(); }); f.src = src; document.body.append(f); });
// A frame with an \`allow\` attribute, which says when its page's steps are done.
const allowed = (src, allow) => new Promise((r) => { const f = document.createElement("iframe"); addEventListener("message", (e) => { if (e.source === f.contentWindow) r(); }); f.allow = allow; f.src = src; document.body.append(f); });
const framed = () => parent.postMessage("done", "*");
const image = (src) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = src; });
const script = (src) => new Promise((r) => { const s = document.createElement("script"); s.onload = s.onerror = r; s.src = src; document.body.append(s); });
const worker = (src) => new Promise((r) => { const w = new Worker(src); w.onmessage = r; });
const get = (src) => fetch(src, { mode: "cors" }).then((r) => r.text());
const go = (url) => { location.href = url; };
const finish = () => fetch("/done");
const report = (name, value) => fetch("/report/" + name, { method: "POST", body: JSON.stringify(value) });
// Not from a frame, which loses a request when its page moves on.
const failed = async (e) => top === self && fetch("/failed", { method: "POST", body: location.pathname + ": " + e });
`;

/** What a page of a scenario answers: its headers and body. */
export type Page = (at: (h: Host, path: string) => string) => {
  readonly headers?: Readonly<Record<string, string>>;
  readonly status?: number;
  readonly script?: string;
};

// Each scenario's pages by `host path`; its first is `start`.
export interface Scenario {
  readonly start: readonly [Host, string];
  readonly pages: Readonly<Record<string, Page>>;
}

// `a /s1` asks for everything; its subresources, frames and worker, then a
// second page of the origin, then another site's page whose frame asks.
const asks: Scenario = {
  start: ["a", "/asks"],
  pages: {
    "a /asks": (at) => ({
      headers: { "Accept-CH": all },
      script: `
await report("page", {
  ua: await navigator.userAgentData.getHighEntropyValues(["architecture", "bitness", "uaFullVersion", "fullVersionList", "model", "platformVersion", "wow64", "formFactors"]),
  deviceMemory: navigator.deviceMemory,
  viewportWidth: innerWidth,
  pixelRatio: devicePixelRatio,
  dark: matchMedia("(prefers-color-scheme: dark)").matches,
});
await image("/asks/img"); await script("/asks/script.js");
await get("/asks/fetch"); await get("${at("b", "/asks/xfetch")}");
await worker("/asks/worker.js");
await frame("/asks/frame"); await frame("${at("b", "/asks/xframe")}");
go("/asks/second");`,
    }),
    "a /asks/second": (at) => ({
      script: `await get("/asks/fetch2"); go("${at("b", "/asks/other")}");`,
    }),
    // A page that asked for nothing, whose frame does.
    "b /asks/other": () => ({
      script: `await signalled("/asks/otherframe"); await get("/asks/ofetch"); await finish();`,
    }),
    "b /asks/otherframe": () => ({
      headers: { "Accept-CH": "Sec-CH-UA-Model" },
      script: `await get("/asks/oframefetch"); framed();`,
    }),
  },
};

// `Critical-CH`: a first request that lacks what the page needs is repeated
// with it, once; not for a hint already sent, not in a frame, and not for one
// the page didn't also ask for.
const critical: Scenario = {
  start: ["c", "/critical"],
  pages: {
    "c /critical": () => ({
      headers: { "Accept-CH": all, "Critical-CH": "Sec-CH-UA-Arch, Sec-CH-UA-Platform-Version" },
      script: `await get("/critical/fetch"); go("/critical/again");`,
    }),
    "c /critical/again": (at) => ({
      headers: { "Accept-CH": all, "Critical-CH": "Sec-CH-UA-Arch, Sec-CH-UA-Platform-Version" },
      script: `await get("/critical/fetch2"); go("${at("d", "/critical/model")}");`,
    }),
    "d /critical/model": (at) => ({
      headers: { "Accept-CH": "Sec-CH-UA-Model", "Critical-CH": "Sec-CH-UA-Model" },
      script: `await get("/critical/mfetch"); go("${at("b", "/critical/unlisted")}");`,
    }),
    "b /critical/unlisted": (at) => ({
      headers: {
        "Accept-CH": "Sec-CH-UA-Arch",
        "Critical-CH": "Sec-CH-UA-Model, Sec-CH-Nonexistent",
      },
      script: `await get("/critical/ufetch"); go("${at("a", "/critical/framed")}");`,
    }),
    "a /critical/framed": (at) => ({
      script: `await frame("${at("b", "/critical/subframe")}"); await finish();`,
    }),
    "b /critical/subframe": () => ({
      headers: { "Accept-CH": "Sec-CH-UA-Bitness", "Critical-CH": "Sec-CH-UA-Bitness" },
    }),
  },
};

// Permissions-Policy: which frames the page's hints go to, and what their
// own requests carry.
const delegated: Scenario = {
  start: ["a", "/delegated"],
  pages: {
    "a /delegated": (at) => ({
      headers: {
        "Accept-CH": all,
        "Permissions-Policy": `ch-ua-full-version-list=(self "${at("b", "")}"), ch-ua-arch=*, ch-ua-platform-version=(), ch-ua-model=("${at("c", "")}")`,
      },
      script: `
await signalled("${at("b", "/delegated/frame")}"); await signalled("${at("c", "/delegated/frame")}");
await signalled("${at("d", "/delegated/frame")}"); await signalled("/delegated/frame");
await get("${at("b", "/delegated/xfetch")}"); await get("${at("c", "/delegated/xfetch")}");
await get("${at("d", "/delegated/xfetch")}"); await get("/delegated/fetch");
await finish();`,
    }),
    "b /delegated/frame": (at) => ({
      script: `await get("/delegated/framefetch"); await frame("${at("c", "/delegated/grandchild")}"); framed();`,
    }),
    "c /delegated/frame": () => ({ script: `await get("/delegated/framefetch"); framed();` }),
    "d /delegated/frame": () => ({ script: `await get("/delegated/framefetch"); framed();` }),
    "a /delegated/frame": () => ({ script: `await get("/delegated/framefetch"); framed();` }),
  },
};

// What the page last asked is what is kept: asked in a redirect's response,
// replaced by the next ask, kept by a response that asks nothing, emptied by
// an empty one.
const kept: Scenario = {
  start: ["a", "/kept"],
  pages: {
    "a /kept": () => ({ status: 302, headers: { Location: "/kept/landing", "Accept-CH": all } }),
    "a /kept/landing": () => ({ script: `go("/kept/next");` }),
    "a /kept/next": () => ({
      headers: { "Accept-CH": "Sec-CH-UA-Arch" },
      script: `await get("/kept/nfetch"); go("/kept/third");`,
    }),
    "a /kept/third": () => ({ script: `await get("/kept/tfetch"); go("/kept/fourth");` }),
    "a /kept/fourth": () => ({
      headers: { "Accept-CH": "" },
      script: `await get("/kept/ffetch"); go("/kept/fifth");`,
    }),
    "a /kept/fifth": () => ({ script: `await get("/kept/fifetch"); await finish();` }),
  },
};

// A page whose own policy keeps the hint from itself, and one that names
// other sites only, though they ask for it as critical: the repeat of the
// first request carries the hint all the same, since the policy of the
// response it answers isn't known when it goes out, and only the requests the
// page makes later are judged by it.
const blocked: Scenario = {
  start: ["a", "/blocked"],
  pages: {
    "a /blocked": (at) => ({
      headers: {
        "Accept-CH": "Sec-CH-UA-Arch",
        "Critical-CH": "Sec-CH-UA-Arch",
        "Permissions-Policy": "ch-ua-arch=()",
      },
      script: `await get("/blocked/fetch"); go("${at("c", "/blocked/others")}");`,
    }),
    "c /blocked/others": (at) => ({
      headers: {
        "Accept-CH": "Sec-CH-UA-Arch",
        "Critical-CH": "Sec-CH-UA-Arch",
        "Permissions-Policy": `ch-ua-arch=("${at("b", "")}")`,
      },
      script: `await get("/blocked/ofetch"); await finish();`,
    }),
  },
};

// A frame of another site that has its own policy, and the requests it makes
// to a third site, to the page's site and to its own.
const nested: Scenario = {
  start: ["a", "/nested"],
  pages: {
    "a /nested": (at) => ({
      headers: {
        "Accept-CH": all,
        "Permissions-Policy": `ch-ua-arch=(self "${at("b", "")}"), ch-ua-model=*`,
      },
      script: `await signalled("${at("b", "/nested/frame")}"); await finish();`,
    }),
    "b /nested/frame": (at) => ({
      headers: { "Permissions-Policy": "ch-ua-arch=*, ch-ua-model=()" },
      script: `
await get("${at("c", "/nested/cfetch")}"); await get("${at("a", "/nested/afetch")}");
await get("/nested/bfetch"); framed();`,
    }),
  },
};

// `<iframe allow>`: the frames of pages that ask for `Sec-CH-UA-Model` and
// `-Arch`, with the attributes below; each frame makes a request of its own
// and one to the page's site (`b` for a frame of `a`). One page has no policy
// of its own, the next shuts the hint, the next names a frame site, the last
// allows everyone.
export interface AllowingFrame {
  readonly name: string;
  readonly host: Host;
  /** The page, or the frame of this name, that holds it. */
  readonly in: string;
  readonly allow: (at: (h: Host, path: string) => string) => string;
}
export const allowingFrames: ReadonlyArray<AllowingFrame> = [
  { name: "none", host: "b", in: "/allowing", allow: () => "" },
  { name: "star", host: "b", in: "/allowing", allow: () => "ch-ua-model *" },
  { name: "src", host: "c", in: "/allowing", allow: () => "ch-ua-model" },
  { name: "self", host: "d", in: "/allowing", allow: () => "ch-ua-model 'self'" },
  { name: "named", host: "b", in: "/allowing", allow: (at) => `ch-ua-model ${at("c", "")}` },
  { name: "two", host: "c", in: "/allowing", allow: () => "ch-ua-arch *; ch-ua-model 'none'" },
  { name: "same", host: "a", in: "/allowing", allow: () => "ch-ua-model 'none'" },
  { name: "upper", host: "d", in: "/allowing", allow: () => "CH-UA-MODEL *" },
  { name: "parent", host: "d", in: "/allowing", allow: () => "ch-ua-model *" },
  { name: "grandchild", host: "b", in: "parent", allow: () => "ch-ua-model *" },
  // A frame without the attribute holds one with it, and the other way round.
  { name: "mid", host: "c", in: "/allowing", allow: () => "" },
  { name: "midchild", host: "b", in: "mid", allow: () => "ch-ua-model *" },
  { name: "outer", host: "b", in: "/allowing", allow: () => "ch-ua-model *" },
  { name: "outerchild", host: "c", in: "outer", allow: () => "" },
  { name: "closedstar", host: "b", in: "/allowing/closed", allow: () => "ch-ua-model *" },
  { name: "namednone", host: "b", in: "/allowing/named-policy", allow: () => "ch-ua-model 'none'" },
  { name: "namedstar", host: "b", in: "/allowing/named-policy", allow: () => "ch-ua-model *" },
  { name: "unnamedstar", host: "d", in: "/allowing/named-policy", allow: () => "ch-ua-model *" },
  { name: "unnamedsrc", host: "c", in: "/allowing/named-policy", allow: () => "ch-ua-model" },
  { name: "namedself", host: "a", in: "/allowing/named-policy", allow: () => "ch-ua-model 'none'" },
  { name: "openframe", host: "b", in: "/allowing/open-policy", allow: () => "ch-ua-model 'none'" },
];
/** The pages of `allowing`, with the policy each sets, in the order they are visited. */
export const allowingPages: ReadonlyArray<{ readonly path: string; readonly policy?: string }> = [
  { path: "/allowing" },
  { path: "/allowing/closed", policy: "ch-ua-model=()" },
  { path: "/allowing/named-policy", policy: "ch-ua-model=(self b)" },
  { path: "/allowing/open-policy", policy: "ch-ua-model=*" },
];

const allowing: Scenario = (() => {
  const pages: Record<string, Page> = {};
  const framesOf = (holder: string) => allowingFrames.filter((f) => f.in === holder);
  const insert = (at: (h: Host, path: string) => string, f: AllowingFrame) =>
    `await allowed("${at(f.host, `/allowing/${f.name}`)}", ${JSON.stringify(f.allow(at))});`;
  // What a frame does: a request of its own, one to the page's site.
  const request = (at: (h: Host, path: string) => string, f: AllowingFrame) =>
    `await get("/allowing/${f.name}/fetch"); await get("${at(f.host === "a" ? "b" : "a", `/allowing/${f.name}/xfetch`)}");`;
  allowingPages.forEach((p, i) => {
    const next = allowingPages[i + 1];
    pages[`a ${p.path}`] = (at) => ({
      headers: {
        "Accept-CH": "Sec-CH-UA-Model, Sec-CH-UA-Arch",
        ...(p.policy === undefined
          ? {}
          : { "Permissions-Policy": p.policy.replace("(self b)", `(self "${at("b", "")}")`) }),
      },
      script: `${framesOf(p.path)
        .map((f) => insert(at, f))
        .join("\n")}\n${next === undefined ? "await finish();" : `go("${at("a", next.path)}");`}`,
    });
  });
  for (const f of allowingFrames)
    pages[`${f.host} /allowing/${f.name}`] = (at) => ({
      script: `${request(at, f)}${framesOf(f.name)
        .map((c) => insert(at, c))
        .join("\n")} framed();`,
    });
  return { start: ["a", "/allowing"], pages };
})();

// The hints beyond the user agent's: the window's and the computer's under
// their legacy names too, the preferences, and the network's. A second page
// of the site, for a browser that kept what the first asked.
export const moreAsked = [
  "Sec-CH-Viewport-Height",
  "Sec-CH-Prefers-Reduced-Motion",
  "Sec-CH-Prefers-Reduced-Transparency",
  "ECT",
  "RTT",
  "Downlink",
  "DPR",
  "Device-Memory",
  "Viewport-Width",
];
const more: Scenario = {
  start: ["a", "/more"],
  pages: {
    "a /more": (at) => ({
      headers: {
        "Accept-CH": moreAsked.join(", "),
      },
      script: `
await report("page", {
  connection: { effectiveType: navigator.connection.effectiveType, rtt: navigator.connection.rtt, downlink: navigator.connection.downlink },
  reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  reducedTransparency: matchMedia("(prefers-reduced-transparency: reduce)").matches,
  deviceMemory: navigator.deviceMemory,
  viewportWidth: innerWidth,
  viewportHeight: innerHeight,
  pixelRatio: devicePixelRatio,
});
await image("/more/img"); await get("/more/fetch"); await frame("${at("b", "/more/frame")}");
go("/more/second");`,
    }),
    "a /more/second": () => ({ script: `await get("/more/fetch2"); await finish();` }),
    "a /more/after": () => ({ script: `await get("/more/afetch"); await finish();` }),
    // A first page of a run that redirects.
    "a /more/redir": () => ({
      status: 302,
      headers: { Location: "/more/after", "Accept-CH": moreAsked.join(", ") },
    }),
    // A first page of a run that makes another hint critical, which it went without.
    "a /more/crit2": () => ({
      headers: {
        "Accept-CH": `${moreAsked.join(", ")}, Sec-CH-UA-Arch`,
        "Critical-CH": "Sec-CH-UA-Arch",
      },
      script: `await get("/more/c2fetch"); await finish();`,
    }),
    // A first page of a run that makes a window-size hint critical.
    "a /more/crit": () => ({
      headers: { "Accept-CH": moreAsked.join(", "), "Critical-CH": "Sec-CH-Viewport-Height" },
      script: `await get("/more/cfetch"); await finish();`,
    }),
  },
};

export const scenarios = {
  asks,
  critical,
  delegated,
  kept,
  blocked,
  nested,
  allowing,
  more,
} as const;
export type ScenarioName = keyof typeof scenarios;

/**
 * Serves a scenario on a port of its own. `start` is where a browser goes;
 * `done` resolves once the last page has finished its steps; `requests`
 * is every request received so far, without the page's own `done`.
 */
export const hintSite = async (name: ScenarioName) => {
  const scenario = scenarios[name];
  // A host that is no address of this computer would leave a page waiting for
  // it until the journey times out.
  for (const address of Object.values(hostName).filter((h) => h.startsWith("127."))) {
    await new Promise<void>((ok, fail) => {
      const probe = net.createServer().once("error", fail);
      probe.listen(0, address, () => probe.close(() => ok()));
    }).catch((cause) => {
      throw new Error(
        `${address} is no address of this computer: add it first with "sudo ifconfig lo0 alias ${address} up"`,
        { cause },
      );
    });
  }
  const requests: Array<Seen> = [];
  const reported = new Map<string, unknown>();
  let finished = () => {};
  let failed = (_why: Error) => {};
  const done = new Promise<void>((ok, fail) => ((finished = ok), (failed = fail)));
  // A test that waits for a request alone never reads it.
  done.catch(() => {});
  let port = 0;
  const at = (h: Host, path: string) => `http://${hostName[h]}:${port}${path}`;
  const waiting = new Map<string, () => void>();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const host = (req.headers.host ?? "").split(":")[0] ?? "";
    const names = req.rawHeaders.filter((_, i) => i % 2 === 0);
    if (url.pathname.startsWith("/report/")) {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        reported.set(url.pathname.slice("/report/".length), JSON.parse(body));
        res.writeHead(204, { "Access-Control-Allow-Origin": "*" }).end();
      });
      return;
    }
    if (url.pathname === "/done") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*" }).end();
      finished();
      return;
    }
    if (url.pathname === "/failed") {
      let why = "";
      req.on("data", (c: Buffer) => (why += c.toString()));
      req.on("end", () => {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*" }).end();
        failed(new Error(`A step of the page ${host}${why}`));
      });
      return;
    }
    waiting.get(url.pathname)?.();
    if (url.pathname !== "/favicon.ico")
      requests.push({
        host,
        path: url.pathname,
        dest: String(req.headers["sec-fetch-dest"]),
        headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
        names,
      });
    const key = `${(Object.entries(hostName).find(([, n]) => n === host) ?? ["?"])[0]} ${url.pathname}`;
    const page = scenario.pages[key];
    const common = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
    if (url.pathname.endsWith("/worker.js")) {
      res
        .writeHead(200, { ...common, "Content-Type": "text/javascript" })
        .end(`fetch("/asks/workerfetch").then(() => postMessage("done"));`);
    } else if (page === undefined) {
      res.writeHead(200, { ...common, "Content-Type": "text/plain" }).end("x");
    } else {
      const p = page(at);
      const body = `<!doctype html><meta charset=utf-8><body><script type="module">${steps}try { ${p.script ?? ""} } catch (e) { await failed(e); }</script>`;
      res
        .writeHead(p.status ?? 200, { ...common, "Content-Type": "text/html", ...p.headers })
        .end(p.status === undefined || p.status < 300 ? body : "");
    }
  });
  await new Promise<void>((r) => server.listen(0, "0.0.0.0", r));
  port = (server.address() as AddressInfo).port;
  return {
    start: at(...scenario.start),
    requests,
    /** Resolves once the `nth` request for `path` has arrived (it is in `requests` by then). */
    arrived: (path: string, nth = 1) =>
      new Promise<void>((r) => {
        const count = () => requests.filter((q) => q.path === path).length;
        if (count() >= nth) return r();
        // Asked as the request arrives, so after it has been pushed.
        waiting.set(path, () =>
          queueMicrotask(() => {
            if (count() >= nth) r();
          }),
        );
      }),
    /** What a page reported of its own browser (`asks`: its `page`). */
    reported,
    /** Resolves once the scenario's last page has finished; rejects as soon as a step of a page itself fails, such as a request with no answer. */
    done,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
};
