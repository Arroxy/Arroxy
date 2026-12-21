// Records what YouTube answers the reader's requests, anonymous, so tests
// replay captured answers (test/captured/<name>.json.gz, gzipped) in place of
// hand-written ones.  Run by hand, from a Mac or anywhere with the network:
//
//   node packages/pages-youtube/test/capture.ts <out dir> <name>=<what> ...
//
// `<what>` is an address, `comments:<top|newest>:<address>` for a video's
// comments, or `suggest:<words>` for the search box's suggestions.  Each
// capture reads the first page and, where it has a next one, that page too,
// through the reader's own code with the library's `fetch` recording the
// exchanges; a GET's request is its query.  The files say they are `captured`, with the day,
// the command and the library's version.  They are committed, so what
// identifies the visitor or the request is dropped before writing:
// `visitorData`, `responseContext`, and tracking parameters.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { LIBRARY_VERSION, makeSession } from "../src/session.ts";
import type { CommentSort } from "@arroxy/pages/reader";
import { commentsOf, readOf } from "../src/reader.ts";

const DROP = new Set(["responseContext", "trackingParams", "clickTrackingParams", "visitorData"]);
const scrub = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(scrub);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v).flatMap(([k, x]) => (DROP.has(k) ? [] : [[k, scrub(x)]])),
  );
};

const [, , out, ...wanted] = process.argv;
if (out === undefined || wanted.length === 0) {
  console.error("usage: capture.ts <out dir> <name>=<address> ...");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

for (const arg of wanted) {
  const eq = arg.indexOf("=");
  const name = arg.slice(0, eq);
  const what = arg.slice(eq + 1);
  const comments = /^comments:(top|newest):(.+)$/.exec(what);
  const words = /^suggest:(.+)$/.exec(what)?.[1];
  const address = comments?.[2] ?? what;
  const exchanges: Array<unknown> = [];
  const recording: typeof fetch = async (input, init) => {
    const req = new Request(input as never, init);
    const body =
      req.method === "POST"
        ? ((await req.clone().json()) as { context?: unknown })
        : Object.fromEntries(new URL(req.url).searchParams);
    const res = await fetch(req);
    const text = await res.clone().text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    const { context: _context, ...request } = body ?? {};
    exchanges.push({
      path: new URL(req.url).pathname.replace("/youtubei/v1", ""),
      request: scrub(request),
      status: res.status,
      response: scrub(json),
    });
    return res;
  };
  const yt = await makeSession(recording, "US");
  let outcome = "read";
  try {
    if (comments !== null) {
      const sort = comments[1] as CommentSort;
      const first = await commentsOf(yt, address, sort, undefined);
      if (first.next !== undefined) await commentsOf(yt, address, sort, first.next);
    } else if (words !== undefined) await yt.getSearchSuggestions(words);
    else {
      const first = await readOf(yt, address, undefined);
      if (first.next !== undefined) await readOf(yt, address, first.next);
    }
  } catch (e) {
    outcome = `failed: ${String(e)}`;
  }
  const fixture = JSON.stringify({
    captured: {
      source: "YouTube's InnerTube, anonymous, as the reader asks it",
      date: new Date().toISOString().slice(0, 10),
      command: `node packages/pages-youtube/test/capture.ts <out> ${arg}`,
      library: `youtubei.js ${LIBRARY_VERSION}`,
      outcome,
    },
    address,
    ...(comments === null ? {} : { comments: comments[1] }),
    ...(words === undefined ? {} : { words }),
    exchanges,
  });
  fs.writeFileSync(path.join(out, `${name}.json.gz`), zlib.gzipSync(fixture, { level: 9 }));
  console.log(name, outcome, exchanges.length, "exchanges");
}
