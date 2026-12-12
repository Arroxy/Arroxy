// The stores (`store.ts`) on the release files' server, reached over HTTPS
// by the release workflows: a server on the loopback that the web server
// routes `/.store/` to, which no store name can reach (none starts with a
// dot).  It runs as its own user, who alone may write the stores' folders.
//
//   node store-server.ts <tokens file> <port>
//
// A request is a POST to `/.store/` with `authorization: Bearer <token>` and
// a `store-request` header holding `store.ts`'s words, a put's bytes its
// body.  The answer's `store-exit` header is the request's exit code
// (`store.ts`'s), its body the request's output, or its message when
// refused.  The token picks the store: the tokens file holds a line
// `<SHA-256 of the token, hex> <absolute folder>` per token, so the server
// never holds a token itself, and each token reaches its one folder.  A
// request without a known token is refused (401) before any of its body is
// read.  How big a body may be is the web server's limit.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { Writable } from "node:stream";
import { serve } from "./store.ts";

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** A server answering store requests for `tokens`, SHA-256 (hex) to folder. */
export const storeServer = (tokens: ReadonlyMap<string, string>): http.Server => {
  const server = http.createServer((req, res) => {
    const refuse = (status: number, why: string) =>
      res.writeHead(status, { "content-type": "text/plain", connection: "close" }).end(`${why}\n`);
    if (req.method !== "POST" || req.url !== "/.store/")
      return refuse(404, "store: POST /.store/ only");
    // A lookup by the token's hash, so how long it takes says nothing of
    // any token's own bytes.
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    const root = bearer === undefined ? undefined : tokens.get(sha256(bearer));
    if (root === undefined) return refuse(401, "store: not a store's token");
    let message = "";
    // Only an answered request writes output, so its first bytes say so.  A
    // client gone mid-answer takes the rest unsent, so `serve` still ends.
    const output = new Writable({
      write: (chunk: Buffer, _, done) => {
        if (res.destroyed) return done();
        if (!res.headersSent)
          res.writeHead(200, { "content-type": "application/octet-stream", "store-exit": "0" });
        if (res.write(chunk)) return done();
        const go = () => {
          res.off("drain", go).off("close", go);
          done();
        };
        res.on("drain", go).on("close", go);
      },
    });
    const errors = new Writable({
      write: (chunk: Buffer, _, done) => {
        message += chunk.toString();
        done();
      },
    });
    serve(root, String(req.headers["store-request"] ?? ""), req, output, errors).then(
      (code) => {
        if (res.headersSent) {
          // The answer ends once every byte `serve` wrote has gone to it.
          if (code === 0) output.end(() => res.end());
          else res.destroy();
          return;
        }
        res
          .writeHead(code === 0 ? 200 : code === 3 ? 404 : 400, {
            "content-type": "text/plain",
            "store-exit": String(code),
            ...(code === 0 ? {} : { connection: "close" }),
          })
          .end(message);
      },
      (e: unknown) => {
        console.error(e);
        if (res.headersSent) res.destroy();
        else refuse(500, "store: failed; the server's log says why");
      },
    );
  });
  // A put of a large installer may take longer than Node's 5 minutes.
  server.requestTimeout = 30 * 60_000;
  // Longer than the web server keeps an idle connection to it (Caddy: 2
  // minutes), so it never sends a request on one this server just closed.
  server.keepAliveTimeout = 3 * 60_000;
  server.headersTimeout = 3 * 60_000 + 10_000;
  return server;
};

if (import.meta.main) {
  const [file, port] = process.argv.slice(2);
  if (file === undefined || !/^\d+$/.test(port ?? "")) {
    console.error("usage: store-server.ts <tokens file> <port>");
    process.exit(2);
  }
  const tokens = new Map<string, string>();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const [hash, folder, ...rest] = line.trim().split(/\s+/);
    if (
      !/^[0-9a-f]{64}$/.test(hash ?? "") ||
      tokens.has(hash ?? "") ||
      folder === undefined ||
      rest.length > 0 ||
      !path.isAbsolute(folder) ||
      fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true
    ) {
      console.error(
        `${file}: each line is <sha256 hex> <absolute folder>, a folder that exists, each hash once`,
      );
      process.exit(2);
    }
    tokens.set(hash ?? "", folder);
  }
  storeServer(tokens).listen(Number(port), "127.0.0.1");
}
