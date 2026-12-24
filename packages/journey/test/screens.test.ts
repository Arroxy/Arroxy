// What the window's rows must say (screens.ts), on rows as a packaged app's
// window gave them (macOS test VM, 2026-12-22), shortened.  The reading
// runs on the packaged app too, in journey.package.test.ts; here on a page
// that stands in for a slow one, and which of the app's pages is read.

import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { expect, it, onTestFinished, vi } from "vitest";
import { type Expected, reading, readScreens, wrong } from "../src/screens.ts";
import { accept, frame, unframe } from "./devtools.fake.ts";

const shown = {
  downloads: [
    "sample-30s Paused",
    "sample-20s Finished 6:54 PM · 12 MB Files missing",
    "sample-5s Finished 6:50 PM",
  ],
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
    "a finished download",
    { ...shown, downloads: shown.downloads.filter((r) => !r.startsWith("sample-20s")) },
    "Downloads has no finished sample-20s",
  ],
  [
    "a file that is there said to be missing",
    {
      ...shown,
      downloads: [...shown.downloads.slice(0, 2), "sample-5s Finished 6:50 PM Files missing"],
    },
    "Downloads says sample-5s's files are missing",
  ],
  [
    "an unfinished one that isn't paused",
    { ...shown, downloads: ["sample-30s Downloading 5%", ...shown.downloads.slice(1)] },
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
  const rows = { downloads: ["Fixture q001 Finished"], sites: [] };
  expect(wrong(left, rows)).toEqual([]);
  expect(wrong(left, { ...shown, downloads: [...rows.downloads, ...shown.downloads] })).toEqual([
    "sample-5s is there",
    "Instagram is there",
  ]);
  // Rows still to load would pass for what is absent.
  expect(wrong(left, { ...rows, downloads: [] })).toEqual([
    "Downloads has no finished Fixture q001",
  ]);
});

// A page as `reading` sees it, each of whose screens opens `late` ms after
// a click in the sidebar, the one before it there until then, and shows its
// `rows` as long again after that.
const slowPage = (rows: typeof shown, late: number) => {
  let open = "Profiles";
  let there: ReadonlyArray<string> = [];
  const waits: Array<NodeJS.Timeout> = [];
  const entries = (["Downloads", "Sites"] as const).map((name) => ({
    querySelector: () => ({ textContent: name }),
    hasAttribute: () => open === name,
    click: () => {
      for (const w of waits.splice(0)) clearTimeout(w);
      waits.push(
        setTimeout(() => {
          open = name;
          there = [];
          const key = name.toLowerCase() as keyof typeof shown;
          waits.push(setTimeout(() => (there = rows[key]), late));
        }, late),
      );
    },
  }));
  return {
    querySelectorAll: (of: string) =>
      of === "button"
        ? []
        : of.includes("data-sidebar")
          ? entries
          : there.map((innerText) => ({ innerText })),
  };
};
// What `reading` answers on such a page, its time the test's own.
const readOn = async (page: ReturnType<typeof slowPage>, expected: Expected) => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const read = new Function("document", `return ${reading(expected, 20_000)}`)(page) as Promise<
    typeof shown
  >;
  const answer = read.then(
    (rows) => wrong(expected, rows),
    (e: Error) => [e.message],
  );
  await vi.advanceTimersByTimeAsync(80_000);
  return answer;
};

const fresh: Expected = {
  done: [{ title: "sample-5s" }],
  paused: [],
  signedIn: [],
  absent: ["sample-30s", "Instagram"],
};
it.each([
  ["all that came is found on screens that take seconds to open and fill", shown, 4_000, all, []],
  [
    "what was to stay behind is found on them too",
    shown,
    200,
    fresh,
    ["sample-30s is there", "Instagram is there"],
  ],
  [
    "a screen with rows that aren't the expected ones is told by what it lacks",
    { ...shown, downloads: ["another"] },
    100,
    { ...all, paused: [] },
    ["Downloads has no finished sample-20s", "Downloads has no finished sample-5s"],
  ],
  ["a screen that never opens is named", shown, 60_000, all, ["Sites never opened"]],
])("%s", async (_, rows, late, expected, says) => {
  expect(await readOn(slowPage(rows, late), expected)).toEqual(says);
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
