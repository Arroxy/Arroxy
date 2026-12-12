// The rules that decide which client hints a request carries and when a
// response is asked again, against what Chrome for Testing did for the same
// pages (fixtures/chromium-hints.json, from the scenarios of hintSite.ts).

import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  type Container,
  clientHints,
  environmentHints,
  type Hint,
  hintValue,
  networkFor,
  networkHints,
  parseHints,
  parsePolicy,
  uaHints,
  type UaValues,
} from "../src/clientHints.ts";
import { acceptLanguages } from "../src/chromiumLook.ts";
import {
  allowingFrames,
  allowingPages,
  type Host,
  hostName,
  moreAsked,
  type Page,
  scenarios,
  type ScenarioName,
} from "./hintSite.ts";

interface Row {
  readonly host: string;
  readonly path: string;
  readonly dest: string;
  readonly hints: ReadonlyArray<string>;
}
const captured = JSON.parse(
  fs.readFileSync(
    fileURLToPath(new URL("./fixtures/chromium-hints.json", import.meta.url)),
    "utf8",
  ),
) as {
  readonly scenarios: Record<string, ReadonlyArray<Row>>;
  readonly headers: Record<string, string>;
  readonly navigator: {
    readonly ua: UaValues;
    readonly deviceMemory: number;
    readonly viewportWidth: number;
    readonly pixelRatio: number;
    readonly dark: boolean;
    readonly reducedMotion: boolean;
    readonly reducedTransparency: boolean;
    readonly viewportHeight: number;
    readonly connection: { effectiveType: string; rtt: number; downlink: number };
  };
  /** What a browser that kept an earlier run's asks sent on its first page. */
  readonly restarted: { readonly path: string; readonly hints: ReadonlyArray<string> };
  /** The same, for a first page whose response makes a window-size hint critical. */
  readonly restartedCritical: ReadonlyArray<Row>;
  /** The same, for a first page that redirects, and for one whose request is sent again. */
  readonly restartedRedirect: ReadonlyArray<Row>;
  readonly restartedRepeat: ReadonlyArray<Row>;
};
const low = ["sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"];

// Chrome for Testing's `Accept-Language` for its one language, en-US, was
// `en-US,en;q=0.9`: Electron numbers the weights of the list it is given, so
// the list is the language and, with a region, the language alone.
it.each([
  { locale: "en-US", list: "en-US,en" },
  { locale: "uk", list: "uk" },
])("sends the language $locale as the list $list", ({ locale, list }) => {
  expect(acceptLanguages(locale)).toBe(list);
});

it("writes each hint's value as Chromium does, from what its navigator says", () => {
  const n = captured.navigator;
  const env = {
    dark: n.dark,
    reducedMotion: n.reducedMotion,
    reducedTransparency: n.reducedTransparency,
    deviceMemory: n.deviceMemory,
    viewportWidth: n.viewportWidth,
    viewportHeight: n.viewportHeight,
    pixelRatio: n.pixelRatio,
    connection: n.connection,
  };
  for (const hint of [...Object.keys(uaHints), ...environmentHints, ...networkHints])
    expect(hintValue(hint as Hint, n.ua, env), hint).toBe(captured.headers[hint]);
});

it.each([
  {
    name: "tokens in any case",
    header: "Sec-CH-UA-Arch, sec-ch-ua-MODEL",
    names: ["sec-ch-ua-arch", "sec-ch-ua-model"],
  },
  {
    name: "quoted names",
    header: '"Sec-CH-UA-Arch", Sec-CH-DPR',
    names: ["sec-ch-ua-arch", "sec-ch-dpr"],
  },
  {
    name: "a name Explore doesn't send",
    header: "Sec-CH-UA-Arch, Save-Data, Sec-CH-Nonexistent",
    names: ["sec-ch-ua-arch"],
  },
  { name: "no header", header: undefined, names: [] },
  { name: "an empty header", header: "", names: [] },
])("reads an Accept-CH of $name", ({ header, names }) => {
  expect([...parseHints(header)].toSorted()).toEqual(names.toSorted());
});

it("reads a Permissions-Policy's client hint directives", () => {
  expect(
    parsePolicy(
      'geolocation=(), ch-ua-arch=*, ch-ua-model=("https://a.example" "https://b.example"), ch-ua-wow64=(self "https://c.example"), ch-ua-bitness=self',
    ),
  ).toEqual(
    new Map([
      ["ch-ua-arch", { all: true, self: false, origins: [] }],
      [
        "ch-ua-model",
        { all: false, self: false, origins: ["https://a.example", "https://b.example"] },
      ],
      ["ch-ua-wow64", { all: false, self: true, origins: ["https://c.example"] }],
      ["ch-ua-bitness", { all: false, self: true, origins: [] }],
    ]),
  );
});

// A request of a scenario, as Explore's session would see it, with the row
// of the capture it answers to.
interface Step {
  readonly id: number;
  readonly host: Host;
  readonly path: string;
  readonly resourceType: "mainFrame" | "subFrame" | "xhr" | "image" | "script";
  /** The page the request belongs to; a navigation of the page itself has none. */
  readonly top?: readonly [Host, string];
  /** The frame that made a subresource request. */
  readonly from?: Host;
  /** The capture's `Sec-Fetch-Dest`, where it isn't the type's usual. */
  readonly dest?: string;
  /** Whether the request already carries `Sec-CH-UA`: not a worker's. */
  readonly carries?: boolean;
  /** What the frame's element says, for a frame that has one. */
  readonly container?: Container;
}
const dests: Record<Step["resourceType"], string> = {
  mainFrame: "document",
  subFrame: "iframe",
  xhr: "empty",
  image: "image",
  script: "script",
};

// Replays the steps in order against the rules and says what each request
// carried, each named by its place among the requests that share its address
// and type; a response that asks to be repeated is answered by the same
// request again, as the session does.  `expected` is what Chrome for Testing
// sent the same requests (its low-entropy hints included, which the session
// adds on its own).
const replay = (
  name: ScenarioName,
  steps: ReadonlyArray<Step>,
  // The captured requests the steps don't stand for.
  without: (row: Row) => boolean = () => false,
) => {
  const port = 4000;
  const at = (h: Host, path: string) => `http://${hostName[h]}:${port}${path}`;
  const hints = clientHints();
  const seen = new Map<string, number>();
  const got: Array<{ request: string; hints: ReadonlyArray<string> }> = [];
  for (const step of steps) {
    const url = at(step.host, step.path);
    const navigation = step.resourceType === "mainFrame" || step.resourceType === "subFrame";
    const key = `${hostName[step.host]} ${step.path} ${step.dest ?? dests[step.resourceType]}`;
    // A page can ask for a repeat once: more is a loop.
    for (let round = 0; round < 2; round++) {
      const names = hints.forRequest({
        id: step.id,
        url,
        resourceType: step.resourceType,
        carriesHints: navigation || step.carries !== false,
        top: step.top === undefined ? undefined : at(...step.top),
        initiator: step.from === undefined ? undefined : at(step.from, "/"),
        container: step.container,
      });
      const nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      const carries = navigation || step.carries !== false;
      got.push({
        request: `${key} #${nth}`,
        hints: [...(carries ? low : []), ...names].toSorted(),
      });
      if (!navigation) break;
      const page = (scenarios[name].pages as Record<string, Page>)[`${step.host} ${step.path}`];
      const headers = Object.fromEntries(
        Object.entries(page?.(at).headers ?? {}).map(([k, v]) => [k, [v]]),
      );
      if (
        !hints.heard({ id: step.id, url, method: "GET", resourceType: step.resourceType, headers })
          .again
      )
        break;
    }
  }
  const counted = new Map<string, number>();
  const expected = captured.scenarios[name]!.filter((r) => !without(r)).map((r) => {
    const key = `${r.host} ${r.path} ${r.dest}`;
    const nth = counted.get(key) ?? 0;
    counted.set(key, nth + 1);
    return { request: `${key} #${nth}`, hints: r.hints.toSorted() };
  });
  const byRequest = (a: { request: string }, b: { request: string }) =>
    a.request.localeCompare(b.request);
  return { got: got.toSorted(byRequest), expected: expected.toSorted(byRequest) };
};

it("sends a page's requests the hints it asked for, and its next page, never another site's, and none to a frame's own Accept-CH", () => {
  const top: [Host, string] = ["a", "/asks"];
  const { got, expected } = replay("asks", [
    { id: 1, host: "a", path: "/asks", resourceType: "mainFrame" },
    { id: 2, host: "a", path: "/asks/img", resourceType: "image", top, from: "a" },
    { id: 3, host: "a", path: "/asks/script.js", resourceType: "script", top, from: "a" },
    { id: 4, host: "a", path: "/asks/fetch", resourceType: "xhr", top, from: "a" },
    { id: 5, host: "b", path: "/asks/xfetch", resourceType: "xhr", top, from: "a" },
    {
      id: 6,
      host: "a",
      path: "/asks/worker.js",
      resourceType: "script",
      dest: "worker",
      top,
      from: "a",
      carries: false,
    },
    {
      id: 7,
      host: "a",
      path: "/asks/workerfetch",
      resourceType: "xhr",
      top,
      from: "a",
      carries: false,
    },
    { id: 8, host: "a", path: "/asks/frame", resourceType: "subFrame", top },
    { id: 10, host: "b", path: "/asks/xframe", resourceType: "subFrame", top },
    { id: 12, host: "a", path: "/asks/second", resourceType: "mainFrame" },
    {
      id: 13,
      host: "a",
      path: "/asks/fetch2",
      resourceType: "xhr",
      top: ["a", "/asks/second"],
      from: "a",
    },
    { id: 14, host: "b", path: "/asks/other", resourceType: "mainFrame" },
    {
      id: 15,
      host: "b",
      path: "/asks/otherframe",
      resourceType: "subFrame",
      top: ["b", "/asks/other"],
    },
    {
      id: 16,
      host: "b",
      path: "/asks/oframefetch",
      resourceType: "xhr",
      top: ["b", "/asks/other"],
      from: "b",
    },
    {
      id: 17,
      host: "b",
      path: "/asks/ofetch",
      resourceType: "xhr",
      top: ["b", "/asks/other"],
      from: "b",
    },
  ]);
  expect(got).toEqual(expected);
});

it("repeats a navigation that lacked a hint its page marked critical, once, and not for a hint already sent, a frame, or a hint the page didn't ask for", () => {
  const first: [Host, string] = ["c", "/critical"];
  const { got, expected } = replay("critical", [
    { id: 1, host: "c", path: "/critical", resourceType: "mainFrame" },
    { id: 2, host: "c", path: "/critical/fetch", resourceType: "xhr", top: first, from: "c" },
    { id: 3, host: "c", path: "/critical/again", resourceType: "mainFrame" },
    {
      id: 4,
      host: "c",
      path: "/critical/fetch2",
      resourceType: "xhr",
      top: ["c", "/critical/again"],
      from: "c",
    },
    { id: 5, host: "d", path: "/critical/model", resourceType: "mainFrame" },
    {
      id: 6,
      host: "d",
      path: "/critical/mfetch",
      resourceType: "xhr",
      top: ["d", "/critical/model"],
      from: "d",
    },
    { id: 7, host: "b", path: "/critical/unlisted", resourceType: "mainFrame" },
    {
      id: 8,
      host: "b",
      path: "/critical/ufetch",
      resourceType: "xhr",
      top: ["b", "/critical/unlisted"],
      from: "b",
    },
    { id: 9, host: "a", path: "/critical/framed", resourceType: "mainFrame" },
    {
      id: 10,
      host: "b",
      path: "/critical/subframe",
      resourceType: "subFrame",
      top: ["a", "/critical/framed"],
    },
  ]);
  expect(got).toEqual(expected);
});

it("sends a frame of another site, on its navigation, only the hints the page's Permissions-Policy names for it", () => {
  const top: [Host, string] = ["a", "/delegated"];
  const { got, expected } = replay(
    "delegated",
    [
      { id: 1, host: "a", path: "/delegated", resourceType: "mainFrame" },
      { id: 2, host: "b", path: "/delegated/frame", resourceType: "subFrame", top },
      { id: 4, host: "c", path: "/delegated/grandchild", resourceType: "subFrame", top },
      { id: 5, host: "c", path: "/delegated/frame", resourceType: "subFrame", top },
      { id: 7, host: "d", path: "/delegated/frame", resourceType: "subFrame", top },
      { id: 9, host: "a", path: "/delegated/frame", resourceType: "subFrame", top },
      { id: 11, host: "b", path: "/delegated/xfetch", resourceType: "xhr", top, from: "a" },
      { id: 12, host: "c", path: "/delegated/xfetch", resourceType: "xhr", top, from: "a" },
      { id: 13, host: "d", path: "/delegated/xfetch", resourceType: "xhr", top, from: "a" },
      { id: 14, host: "a", path: "/delegated/fetch", resourceType: "xhr", top, from: "a" },
    ],
    // What a frame's own requests carry follows from its own policy, which only the frame knows.
    (row) => row.path === "/delegated/framefetch",
  );
  expect(got).toEqual(expected);
});

it("keeps what a page asked in a redirect's response, replaces it with its next ask, keeps it through a response that asks nothing, and drops it for an empty one", () => {
  const at = (path: string): [Host, string] => ["a", path];
  const { got, expected } = replay("kept", [
    { id: 1, host: "a", path: "/kept", resourceType: "mainFrame" },
    { id: 2, host: "a", path: "/kept/landing", resourceType: "mainFrame" },
    { id: 3, host: "a", path: "/kept/next", resourceType: "mainFrame" },
    {
      id: 4,
      host: "a",
      path: "/kept/nfetch",
      resourceType: "xhr",
      top: at("/kept/next"),
      from: "a",
    },
    { id: 5, host: "a", path: "/kept/third", resourceType: "mainFrame" },
    {
      id: 6,
      host: "a",
      path: "/kept/tfetch",
      resourceType: "xhr",
      top: at("/kept/third"),
      from: "a",
    },
    { id: 7, host: "a", path: "/kept/fourth", resourceType: "mainFrame" },
    {
      id: 8,
      host: "a",
      path: "/kept/ffetch",
      resourceType: "xhr",
      top: at("/kept/fourth"),
      from: "a",
    },
    { id: 9, host: "a", path: "/kept/fifth", resourceType: "mainFrame" },
    {
      id: 10,
      host: "a",
      path: "/kept/fifetch",
      resourceType: "xhr",
      top: at("/kept/fifth"),
      from: "a",
    },
  ]);
  expect(got).toEqual(expected);
});

it("repeats a navigation that lacked a critical hint though the page's own policy keeps the hint from itself, or names only other sites, and once", () => {
  const { got, expected } = replay("blocked", [
    { id: 1, host: "a", path: "/blocked", resourceType: "mainFrame" },
    {
      id: 2,
      host: "a",
      path: "/blocked/fetch",
      resourceType: "xhr",
      top: ["a", "/blocked"],
      from: "a",
    },
    { id: 3, host: "c", path: "/blocked/others", resourceType: "mainFrame" },
    {
      id: 4,
      host: "c",
      path: "/blocked/ofetch",
      resourceType: "xhr",
      top: ["c", "/blocked/others"],
      from: "c",
    },
  ]);
  expect(got).toEqual(expected);
});

// The page of a frame of `allowingFrames`, and the place of the page it holds
// it in, to the frame's own navigation as its element's `allow` says.
it("sends a frame the hints its allow attribute names for it, and for the page's policy the ones it names itself, and what the attribute doesn't name as without it", () => {
  const at = (h: Host, path: string) => `http://${hostName[h]}:4000${path}`;
  const rootOf = (holder: string): string =>
    holder.startsWith("/") ? holder : rootOf(allowingFrames.find((f) => f.name === holder)!.in);
  const hostOf = (holder: string): Host =>
    holder.startsWith("/") ? "a" : allowingFrames.find((f) => f.name === holder)!.host;
  const steps: Array<Step> = [];
  allowingPages.forEach((page) => {
    steps.push({ id: steps.length + 1, host: "a", path: page.path, resourceType: "mainFrame" });
    for (const f of allowingFrames.filter((f) => rootOf(f.in) === page.path))
      steps.push({
        id: steps.length + 1,
        host: f.host,
        path: `/allowing/${f.name}`,
        resourceType: "subFrame",
        top: ["a", page.path],
        container: {
          allow: f.allow(at),
          src: at(f.host, `/allowing/${f.name}`),
          embedder: at(hostOf(f.in), ""),
        },
      });
  });
  const { got, expected } = replay("allowing", steps, (row) => row.dest === "empty");
  expect(got).toEqual(expected);
});

it("sends nothing to a request of another site's frame that can't be asked about its policy, as a frame that enables nothing", () => {
  const top: [Host, string] = ["a", "/allowing"];
  const { got, expected } = replay(
    "allowing",
    [
      { id: 1, host: "a", path: "/allowing", resourceType: "mainFrame" },
      {
        id: 2,
        host: "b",
        path: "/allowing/none",
        resourceType: "subFrame",
        top,
        container: {
          allow: "",
          src: "http://localhost:4000/allowing/none",
          embedder: "http://127.0.0.1:4000",
        },
      },
      { id: 3, host: "b", path: "/allowing/none/fetch", resourceType: "xhr", top, from: "b" },
      { id: 4, host: "a", path: "/allowing/none/xfetch", resourceType: "xhr", top, from: "b" },
    ],
    (row) => !(row.path === "/allowing" || row.path.startsWith("/allowing/none")),
  );
  expect(got).toEqual(expected);
});

it("sends the preferences, the network's and the legacy-named hints a page asked for, to its requests and to its next page", () => {
  const top: [Host, string] = ["a", "/more"];
  const { got, expected } = replay("more", [
    { id: 1, host: "a", path: "/more", resourceType: "mainFrame" },
    { id: 2, host: "a", path: "/more/img", resourceType: "image", top, from: "a" },
    { id: 3, host: "a", path: "/more/fetch", resourceType: "xhr", top, from: "a" },
    { id: 4, host: "b", path: "/more/frame", resourceType: "subFrame", top },
    { id: 5, host: "a", path: "/more/second", resourceType: "mainFrame" },
    {
      id: 6,
      host: "a",
      path: "/more/fetch2",
      resourceType: "xhr",
      top: ["a", "/more/second"],
      from: "a",
    },
  ]);
  expect(got).toEqual(expected);
});

it("keeps what an origin asked across a restart, as the first page after one shows, and forgets it with the site's data", () => {
  const url = "http://127.0.0.1:4000/more";
  const headers = { "Accept-CH": [moreAsked.join(", ")] };
  const saved: Array<Record<string, ReadonlyArray<string>>> = [];
  const before = clientHints({ changed: (now) => saved.push(now) });
  before.forRequest({ id: 1, url, resourceType: "mainFrame", carriesHints: true });
  before.heard({ id: 1, url, method: "GET", resourceType: "mainFrame", headers });
  // The same ask again changes nothing to keep.
  before.forRequest({ id: 2, url, resourceType: "mainFrame", carriesHints: true });
  before.heard({ id: 2, url, method: "GET", resourceType: "mainFrame", headers });
  expect(saved).toHaveLength(1);
  // What the saved file holds goes through JSON, as it does on disk.
  const after = clientHints({ was: JSON.parse(JSON.stringify(saved[0])) as unknown });
  const first = after.forRequest({
    id: 3,
    url: "http://127.0.0.1:4000/more/after",
    resourceType: "mainFrame",
    carriesHints: true,
  });
  // Chromium has no window size before its first page has loaded, so that page
  // goes without the two hints that tell it, and its next page has them.
  expect([...first, ...low].toSorted()).toEqual(captured.restarted.hints.toSorted());
  after.heard({
    id: 3,
    url: "http://127.0.0.1:4000/more/after",
    method: "GET",
    resourceType: "mainFrame",
    headers: {},
  });
  expect(
    after.forRequest({
      id: 8,
      url: "http://127.0.0.1:4000/more/second",
      resourceType: "mainFrame",
      carriesHints: true,
    }),
  ).toEqual(expect.arrayContaining(["viewport-width", "sec-ch-viewport-height"]));
  // Another origin asked nothing, and a file that isn't ours changes nothing.
  expect(
    after.forRequest({
      id: 4,
      url: "http://localhost:4000/",
      resourceType: "mainFrame",
      carriesHints: true,
    }),
  ).toEqual([]);
  // A file that isn't ours changes nothing, and its good entries stay.
  expect(() => clientHints({ was: "nonsense" })).not.toThrow();
  const mixed = clientHints({
    was: { "http://127.0.0.1:4000": ["dpr", 5], "not an origin": ["dpr"], "http://a.test": 5 },
  });
  expect(mixed.forRequest({ id: 6, url, resourceType: "mainFrame", carriesHints: true })).toEqual([
    "dpr",
  ]);
  expect(
    mixed.forRequest({
      id: 7,
      url: "http://a.test/",
      resourceType: "mainFrame",
      carriesHints: true,
    }),
  ).toEqual([]);
  const gone: Array<Record<string, ReadonlyArray<string>>> = [];
  const emptied = clientHints({ was: saved[0], changed: (now) => gone.push(now) });
  emptied.forget();
  expect(gone).toEqual([{}]);
  expect(emptied.forRequest({ id: 5, url, resourceType: "mainFrame", carriesHints: true })).toEqual(
    [],
  );
});

it("repeats nothing for a window-size hint the first page of a run makes critical, as Chromium sends none before its window's size is known", () => {
  const url = "http://127.0.0.1:4000/more/crit";
  const was = { "http://127.0.0.1:4000": ["sec-ch-viewport-height", "dpr"] };
  const hints = clientHints({ was });
  const sent = hints.forRequest({ id: 1, url, resourceType: "mainFrame", carriesHints: true });
  const row = captured.restartedCritical.find((r) => r.dest === "document")!;
  expect(captured.restartedCritical.filter((r) => r.dest === "document")).toHaveLength(1);
  expect(sent.every((h) => row.hints.includes(h))).toBe(true);
  expect(sent).not.toContain("sec-ch-viewport-height");
  expect(
    hints.heard({
      id: 1,
      url,
      method: "GET",
      resourceType: "mainFrame",
      headers: {
        "Accept-CH": ["Sec-CH-Viewport-Height, DPR"],
        "Critical-CH": ["Sec-CH-Viewport-Height"],
      },
    }).again,
  ).toBe(false);
  // Once the page has answered, its requests carry it.
  expect(
    hints.forRequest({
      id: 2,
      url: "http://127.0.0.1:4000/more/cfetch",
      resourceType: "xhr",
      carriesHints: true,
      top: url,
      initiator: "http://127.0.0.1:4000",
    }),
  ).toContain("sec-ch-viewport-height");
});

// What Chromium sent a first page that redirects, and one whose request it
// sent again, once the first response was in.
it("sends the window's size with what follows the first response of a run, a redirect's target or a request sent again", () => {
  const origin = "http://127.0.0.1:4000";
  const was = { [origin]: moreAsked.map((h) => h.toLowerCase()) };
  const hintsOf = (hints: ReadonlyArray<string>) => hints.toSorted();
  const redirected = clientHints({ was });
  const named = (path: string, id: number) =>
    [
      ...low,
      ...redirected.forRequest({
        id,
        url: `${origin}${path}`,
        resourceType: "mainFrame",
        carriesHints: true,
      }),
    ].toSorted();
  const [hop, target] = captured.restartedRedirect.filter((r) => r.dest === "document");
  expect(named("/more/redir", 1)).toEqual(hintsOf(hop!.hints));
  redirected.heard({
    id: 1,
    url: `${origin}/more/redir`,
    method: "GET",
    resourceType: "mainFrame",
    headers: {},
  });
  expect(named("/more/after", 1)).toEqual(hintsOf(target!.hints));

  const repeating = clientHints({ was });
  const url = `${origin}/more/crit2`;
  const asked = (id: number) =>
    [
      ...low,
      ...repeating.forRequest({ id, url, resourceType: "mainFrame", carriesHints: true }),
    ].toSorted();
  const [first, again] = captured.restartedRepeat.filter((r) => r.dest === "document");
  expect(asked(2)).toEqual(hintsOf(first!.hints));
  const answer = {
    "Accept-CH": [`${moreAsked.join(", ")}, Sec-CH-UA-Arch`],
    "Critical-CH": ["Sec-CH-UA-Arch"],
  };
  expect(
    repeating.heard({ id: 2, url, method: "GET", resourceType: "mainFrame", headers: answer })
      .again,
  ).toBe(true);
  expect(asked(2)).toEqual(hintsOf(again!.hints));
});

it("forgets what the sites of some hosts asked, subdomains included, with their cookies, and keeps the last 1000 origins to ask", () => {
  const was = {
    "https://example.com": ["dpr"],
    "https://www.example.com": ["dpr"],
    "https://notexample.com": ["dpr"],
  };
  const seen: Array<Record<string, ReadonlyArray<string>>> = [];
  const hints = clientHints({ was, changed: (now) => seen.push(now) });
  hints.forget([".example.com"]);
  expect(Object.keys(seen[0]!)).toEqual(["https://notexample.com"]);
  const many = Object.fromEntries(
    Array.from({ length: 1001 }, (_, i) => [`https://site${i}.test`, ["dpr"]]),
  );
  const kept: Array<Record<string, ReadonlyArray<string>>> = [];
  const loaded = clientHints({ was: many, changed: (now) => kept.push(now) });
  loaded.forget(["nobody.test"]);
  expect(Object.keys(kept[0]!)).toHaveLength(1000);
  expect(kept[0]!["https://site0.test"]).toBeUndefined();
});

// The rules Chromium's client_hints.cc gives the network's numbers: a factor
// of 0.90 to 1.10 that follows from the host and a number of the device's own,
// a round trip time of at most 3 s in steps of 50 ms, a downlink of at most
// 10 Mbps in steps of 0.05, and the effective type as it is.
it("gives a site the network's numbers varied by its host and the device's salt, rounded and capped as Chromium does", () => {
  const raw = { effectiveType: "3g", rtt: 1000, downlink: 2 };
  const hosts = Array.from({ length: 40 }, (_, i) => `site${i}.example`);
  const seen = hosts.map((h) => networkFor(h, raw, 7));
  for (const n of seen) {
    expect(n.effectiveType).toBe("3g");
    expect(n.rtt % 50).toBe(0);
    expect(n.rtt).toBeGreaterThanOrEqual(900);
    expect(n.rtt).toBeLessThanOrEqual(1100);
    expect(Math.round(n.downlink * 1000) % 50).toBe(0);
    expect(n.downlink).toBeGreaterThanOrEqual(1.8);
    expect(n.downlink).toBeLessThanOrEqual(2.2);
  }
  // Hosts differ among themselves, one host doesn't from one request to the next, and
  // another device (salt) sees the hosts differently.
  expect(new Set(seen.map((n) => `${n.rtt} ${n.downlink}`)).size).toBeGreaterThan(3);
  expect(networkFor(hosts[0]!, raw, 7)).toEqual(seen[0]);
  expect(hosts.map((h) => networkFor(h, raw, 8))).not.toEqual(seen);
  // A reading at a cap is at the cap for every site, and a small one rounds
  // to the nearest step, never down.
  expect(
    hosts.map((h) => networkFor(h, { effectiveType: "4g", rtt: 3000, downlink: 10 }, 7)),
  ).toEqual(hosts.map(() => ({ effectiveType: "4g", rtt: 3000, downlink: 10 })));
  for (const h of hosts) {
    const small = networkFor(h, { effectiveType: "4g", rtt: 40, downlink: 0.04 }, 7);
    expect([small.rtt, small.downlink]).toEqual([50, 0.05]);
  }
  // At most 3 s and 10 Mbps, whatever the factor; none stays none.
  const fast = networkFor("a.example", { effectiveType: "slow-2g", rtt: 9000, downlink: 40 }, 3);
  expect([fast.rtt, fast.downlink]).toEqual([3000, 10]);
  expect(networkFor("a.example", { effectiveType: "4g", rtt: 0, downlink: 0 }, 3)).toEqual({
    effectiveType: "4g",
    rtt: 0,
    downlink: 0,
  });
});

it("repeats a navigation that went without a critical hint, not once it has gone with it, and never a POST", () => {
  const url = "http://127.0.0.1:4000/critical";
  const headers = { "Accept-CH": ["Sec-CH-UA-Arch"], "Critical-CH": ["Sec-CH-UA-Arch"] };
  const hints = clientHints();
  hints.forRequest({ id: 1, url, resourceType: "mainFrame", carriesHints: true });
  expect(hints.heard({ id: 1, url, method: "GET", resourceType: "mainFrame", headers }).again).toBe(
    true,
  );
  // The repeat goes out with the hint, and its answer asks the same.
  expect(hints.forRequest({ id: 1, url, resourceType: "mainFrame", carriesHints: true })).toContain(
    "sec-ch-ua-arch",
  );
  expect(hints.heard({ id: 1, url, method: "GET", resourceType: "mainFrame", headers }).again).toBe(
    false,
  );
  const other = clientHints();
  other.forRequest({ id: 2, url, resourceType: "mainFrame", carriesHints: true });
  expect(
    other.heard({ id: 2, url, method: "POST", resourceType: "mainFrame", headers }).again,
  ).toBe(false);
});

it("sends the first request of a new page the hints it asked for though the shell still names the page before, and a frame's request of another site's origin none", () => {
  const page = "http://127.0.0.2:4000";
  const framed = "http://127.0.0.3:4000";
  const before = "http://127.0.0.1:3000/asks";
  const hints = clientHints();
  for (const [id, origin] of [
    [1, page],
    [2, framed],
  ] as const) {
    hints.forRequest({ id, url: `${origin}/p`, resourceType: "mainFrame", carriesHints: true });
    hints.heard({
      id,
      url: `${origin}/p`,
      method: "GET",
      resourceType: "mainFrame",
      headers: { "Accept-CH": ["Sec-CH-UA-Arch"] },
    });
  }
  const fetchOf = (origin: string, more: { top: string; mainFrame: boolean }) =>
    hints.forRequest({
      id: 3,
      url: `${origin}/fetch`,
      resourceType: "xhr",
      carriesHints: true,
      initiator: origin,
      ...more,
    });
  // The page's own first fetch, while the shell's URL is still the page before.
  expect(fetchOf(page, { top: before, mainFrame: true })).toEqual(["sec-ch-ua-arch"]);
  // A frame of another site that asked too is judged by the page it is in.
  expect(fetchOf(framed, { top: page, mainFrame: false })).toEqual([]);
});
