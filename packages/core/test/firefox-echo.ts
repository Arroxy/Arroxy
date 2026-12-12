// The echo server captured/firefox-requests.json was recorded against: it
// prints each request's raw header list, in the order it arrived, as JSON
// lines of `{path, httpVersion, rawHeaders}`.  It serves:
//   /page                a page showing /img.png from the other origin
//                        (localhost <-> 127.0.0.1) and /same.png from its own
//   /img.png, /same.png  a 1x1 PNG
//   /set                 a redirect to /hop that sets a cookie
//   /hop                 a redirect to 127.0.0.1's /nav
//   anything else        a page
//
// To capture again, in a throwaway macOS virtual machine (a Tart one, say):
// `brew install node` and `brew install --cask firefox`, copy this file in,
// run `node firefox-echo.ts 8780`, then open each of
// `http://localhost:8780/page`, `http://localhost:8780/set` and
// `http://<the VM's own address>:8780/page` once, each in a fresh profile:
// `firefox --headless --no-remote --profile <a new empty folder> <url>`.

import * as http from "node:http";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const port = Number(process.argv[2] ?? 8780);
const page = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    console.log(
      JSON.stringify({
        path: url.pathname,
        httpVersion: req.httpVersion,
        rawHeaders: req.rawHeaders,
      }),
    );
    if (url.pathname.endsWith(".png")) {
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      res.end(PNG);
    } else if (url.pathname === "/set") {
      res.writeHead(302, { location: "/hop", "set-cookie": "a=1; Path=/; SameSite=Lax" });
      res.end();
    } else if (url.pathname === "/hop") {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/nav` });
      res.end();
    } else if (url.pathname === "/page") {
      const other = (req.headers.host ?? "").startsWith("localhost")
        ? `http://127.0.0.1:${port}`
        : `http://localhost:${port}`;
      res.writeHead(200, page);
      res.end(`<!doctype html><title>p</title><img src="${other}/img.png"><img src="/same.png">`);
    } else {
      res.writeHead(200, page);
      res.end("<!doctype html><title>n</title>ok");
    }
  })
  .listen(port, "0.0.0.0");
