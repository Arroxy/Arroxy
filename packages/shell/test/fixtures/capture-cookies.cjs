// Makes `chromium-cookies.sqlite`, the cookie database the shipped Electron
// writes for a session that holds a partitioned (CHIPS) cookie, an
// unpartitioned third-party one and a first-party one, all with throwaway
// values on `*.localhost`, each with a Max-Age: Chromium keeps no session
// cookie on disk.  Run it with the Electron the repo pins, hidden
// and without a Dock icon:
//
//   node_modules/.bin/electron packages/shell/test/fixtures/capture-cookies.cjs <out folder>
//
// It prints the Electron and Chromium versions it ran on; the database is
// copied from `<session>/Cookies` after `cookies.flushStore()`.
// A site's `Partitioned` cookie is set by a frame of `b.localhost` that
// `a.localhost` embeds, which is what gives it a top-frame site.

const { app, BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const out = path.resolve(process.argv[2] ?? ".");
app.dock?.hide();
app.setPath("userData", fs.mkdtempSync(path.join(require("node:os").tmpdir(), "arroxy-cookies-")));

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => {
    const host = req.headers.host ?? "";
    if (host.startsWith("a.")) {
      res.setHeader("Set-Cookie", "first=1; Path=/; Max-Age=86400");
      res.setHeader("Content-Type", "text/html");
      res.end(`<iframe src="http://b.localhost:${server.address().port}/frame"></iframe>`);
    } else {
      res.setHeader("Set-Cookie", [
        "partitioned=1; Path=/frame; Max-Age=86400; Secure; SameSite=None; Partitioned",
        "third=1; Path=/frame; Max-Age=86400; Secure; SameSite=None",
      ]);
      res.setHeader("Content-Type", "text/html");
      res.end("<p>frame</p>");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ses = session.fromPartition("persist:capture");
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  const framed = new Promise((resolve) =>
    win.webContents.on("did-frame-finish-load", (_e, isMainFrame) => {
      if (!isMainFrame) resolve();
    }),
  );
  // A page that never loads would hold the run for good.
  setTimeout(() => {
    console.error("the page and its frame didn't load in 20 s");
    app.exit(1);
  }, 20_000).unref();
  await win.loadURL(`http://a.localhost:${server.address().port}/`);
  await framed;
  await ses.cookies.flushStore();
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(path.join(ses.storagePath, "Cookies"), path.join(out, "chromium-cookies.sqlite"));
  console.log(`electron ${process.versions.electron}, chrome ${process.versions.chrome}`);
  console.log(JSON.stringify((await ses.cookies.get({})).map((c) => [c.domain, c.name, c.path])));
  server.close();
  app.quit();
});
