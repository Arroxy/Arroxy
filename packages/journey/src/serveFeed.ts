// A folder's files served over HTTP as an update feed, at `/feed/`, on a
// machine's own loopback: the candidate's feed for the parent a gate step
// updates, and for old Arroxy, which reads only a loopback feed.  Files
// only, with the Range requests a resumed download makes.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";

export interface Feed {
  /** The feed's address, with its trailing slash. */
  readonly url: string;
  readonly close: () => Promise<void>;
}

/** The files of `folder`, served at `/feed/` on `address`:`port` (0 for any port). */
export const serveFeed = (folder: string, address: string, port: number): Promise<Feed> =>
  new Promise((resolve, reject) => {
    const root = path.resolve(folder);
    const answer = (req: http.IncomingMessage, res: http.ServerResponse) => {
      const at = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
      const file = at.startsWith("/feed/") ? path.resolve(root, at.slice("/feed/".length)) : "";
      const inside = file.startsWith(`${root}${path.sep}`);
      const stat = inside ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
      if (stat === undefined || !stat.isFile()) return void res.writeHead(404).end();
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
      const start = range === null ? 0 : Number(range[1]);
      const end = range === null || range[2] === "" ? stat.size - 1 : Number(range[2]);
      if (start > end || end >= stat.size)
        return void res.writeHead(416, { "content-range": `bytes */${stat.size}` }).end();
      res.writeHead(range === null ? 200 : 206, {
        "content-length": end - start + 1,
        "accept-ranges": "bytes",
        ...(range === null ? {} : { "content-range": `bytes ${start}-${end}/${stat.size}` }),
      });
      if (req.method === "HEAD") return void res.end();
      fs.createReadStream(file, { start, end })
        .on("error", () => res.destroy())
        .pipe(res);
    };
    const server = http.createServer((req, res) => {
      try {
        answer(req, res);
      } catch {
        // A path no file can have (a bad escape, a file named as a folder).
        if (!res.headersSent) res.writeHead(404).end();
        else res.destroy();
      }
    });
    server.once("error", reject);
    server.listen(port, address, () =>
      resolve({
        url: `http://${address}:${(server.address() as AddressInfo).port}/feed/`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      }),
    );
  });
