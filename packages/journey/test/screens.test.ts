// What the window's rows must say (screens.ts), on rows as a packaged app's
// window gave them (macOS test VM, 2026-12-22), shortened.  The reading
// itself runs on the packaged app, in journey.package.test.ts; here only
// which of the app's pages is read.

import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { expect, it, onTestFinished } from "vitest";
import { type Expected, readScreens, wrong } from "../src/screens.ts";
import { accept, frame, unframe } from "./devtools.fake.ts";

const shown = {
  done: ["sample-20s Finished 6:54 PM · 12 MB Files missing", "sample-5s Finished 6:50 PM"],
  downloads: ["sample-30s Paused"],
  sites: ["Instagram Signed in 11 seconds ago, from Explore Lectures"],
};
const all: Expected = {
  done: [
    { title: "sample-20s", missing: true },
    { title: "sample-5s", missing: false },
  ],
  paused: ["sample-30s"],
  signedIn: ["Instagram"],
  absent: [],
};

it.each([
  [
    "a finished download Done lacks",
    { ...shown, done: shown.done.slice(1) },
    "Done has no sample-20s",
  ],
  [
    "a file that is there said to be missing",
    { ...shown, done: [shown.done[0]!, "sample-5s Finished 6:50 PM Files missing"] },
    "Done says sample-5s's files are missing",
  ],
  [
    "an unfinished one that isn't paused",
    { ...shown, downloads: ["sample-30s Downloading 5%"] },
    "Downloads has no paused sample-30s",
  ],
  [
    "a site that isn't signed in",
    { ...shown, sites: ["Instagram Not signed in"] },
    "Sites has no sign-in at Instagram",
  ],
])("the window is as expected only without %s", (_, rows, says) => {
  expect(wrong(all, shown)).toEqual([]);
  expect(wrong(all, rows)).toEqual([says]);
});

it("what was left behind may be on no screen, beside the downloads the user had", () => {
  const left: Expected = {
    done: [{ title: "Fixture q001" }],
    paused: [],
    signedIn: [],
    absent: ["sample-5s", "Instagram"],
  };
  const rows = { done: ["Fixture q001 Finished"], downloads: [], sites: [] };
  expect(wrong(left, rows)).toEqual([]);
  expect(wrong(left, { ...shown, done: [...rows.done, ...shown.done] })).toEqual([
    "sample-5s is there",
    "Instagram is there",
  ]);
  // Rows still to load would pass for what is absent.
  expect(wrong(left, { ...rows, done: [] })).toEqual(["Done has no Fixture q001"]);
});

// On Windows the app has a second window that loads nothing and so never
// answers (packages/shell/src/main.ts), and with Explore open a site's page.
//
// The app's debugging port, listing pages at these addresses: the one with
// none never answers, any other gives the next of `answers`.
const portOf = async (pages: ReadonlyArray<string>, answers: Array<unknown>) => {
  const asked: Array<string> = [];
  const server = http.createServer((_, res) => {
    const { port } = server.address() as AddressInfo;
    res.end(
      JSON.stringify(
        pages.map((url, i) => ({
          type: "page",
          url,
          webSocketDebuggerUrl: `ws://127.0.0.1:${String(port)}/${String(i)}`,
        })),
      ),
    );
  });
  server.on("upgrade", (req, socket: Duplex) => {
    const page = pages[Number(String(req.url).slice(1))]!;
    accept(req, socket);
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      if ((data[0]! & 15) !== 1) return void socket.end();
      asked.push(page);
      if (page === "") return;
      const { id } = JSON.parse(unframe(data)) as { id: number };
      socket.write(frame(JSON.stringify({ id, result: { result: { value: answers.shift() } } })));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { port, asked };
};

it("reads the app's own window, and neither waits for a page that never answers nor asks a site's", async () => {
  const own = `${RENDERER_ORIGIN}/`;
  const { port, asked } = await portOf(
    ["", "https://www.instagram.com/", own],
    ["first start", shown],
  );
  expect(await readScreens(port, all, 30_000)).toEqual({ wrong: [], rows: shown });
  expect(asked).toEqual([own, own]);
});

it("says the app opened no window when it lists only the page that never answers", async () => {
  const { port } = await portOf([""], []);
  expect(await readScreens(port, all, 1)).toEqual({ wrong: ["the app opened no window"] });
});
