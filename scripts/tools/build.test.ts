// build.ts run as a publish runs it, on pins of a site's files: what it
// fetches, what it writes and what it takes from the build the hosts serve.

import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { decodeList, fileOf, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { generateKeys } from "../../packages/manifest/src/sign.ts";

const run = promisify(execFile);
const keys = generateKeys();
const HOST = "https://tools.example.test";

// The site's files: each tool's one upstream file and the source tarball.
const files: Record<string, string> = {
  "tool-1.0": "#!/bin/sh\necho tool 1.0\n",
  "tool-1.0-src.tar.gz": "tool 1.0's source",
  "other-2.0": "#!/bin/sh\necho other 2.0\n",
  "other-2.1": "#!/bin/sh\necho other 2.1\n",
};
const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

// Each request, `get /<file>`, or `check /<file>` for one asking for a
// range, as the source check does.
const asked: Array<string> = [];
let server: http.Server;
let site = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    asked.push(`${req.headers.range === undefined ? "get" : "check"} ${req.url}`);
    const body = files[(req.url ?? "").slice(1)];
    res.statusCode = body === undefined ? 404 : 200;
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  site = `http://127.0.0.1:${address.port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

// A bare executable kept under its file name.
const pin = (file: string) => ({
  assets: [{ url: `${site}/${file}`, sha256: sha(files[file]!) }],
  keep: [file],
  files: { run: file },
});
// A file of Arroxy's own that `tool` adds, by its path from the
// repository's root, as pins name one.
const own = path.join(tempFolder("own"), "own.txt");
const root = path.resolve(import.meta.dirname, "../..");
// `tool` (GPL, with a source, adding `own`) and `other` (MIT) for
// linux-x64; `change` bumps `other`, keeps all of `tool`'s folder (the same
// file), rewrites the source's note or adds a part to it.
type Change = { other?: string; keepAll?: true; note?: string; part?: string };
const inputs = (change: Change = {}) => ({
  pins: {
    tool: {
      version: "1.0",
      licence: "GPL-3.0-or-later",
      platforms: {
        "linux-x64": {
          ...pin("tool-1.0"),
          ...(change.keepAll === undefined ? {} : { keep: ["."] }),
          add: { "own.txt": path.relative(root, own) },
        },
      },
    },
    other: {
      version: change.other ?? "2.0",
      licence: "MIT",
      platforms: { "linux-x64": pin(`other-${change.other ?? "2.0"}`) },
    },
  },
  sources: {
    tool: {
      version: "1.0",
      note: change.note ?? "Built from the tarball.",
      items: [
        {
          url: `${site}/tool-1.0-src.tar.gz`,
          sha256: sha(files["tool-1.0-src.tar.gz"]!),
          path: "tool-1.0-src.tar.gz",
        },
        ...(change.part === undefined
          ? []
          : [{ url: `${site}/${change.part}`, sha256: "0".repeat(64), path: change.part }]),
      ],
    },
  },
});

// Runs build.ts on `i`, on `previous` as the hosts serve it when given, and
// returns its folder.
const build = async (i: ReturnType<typeof inputs>, previous?: string) => {
  const dir = tempFolder("build");
  for (const [name, value] of Object.entries({ "pins.json": i.pins, "sources.json": i.sources }))
    fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  fs.writeFileSync(path.join(dir, "key.pem"), keys.privateKey);
  const out = path.join(dir, "out");
  await run(process.execPath, [
    path.join(import.meta.dirname, "build.ts"),
    "--key",
    path.join(dir, "key.pem"),
    "--out",
    out,
    "--base-url",
    HOST,
    "--hosts",
    HOST,
    "--pins",
    path.join(dir, "pins.json"),
    "--sources",
    path.join(dir, "sources.json"),
    ...(previous === undefined ? [] : ["--previous", previous]),
  ]);
  return out;
};
const listOf = (out: string): Manifest => {
  const decoded = decodeList(fs.readFileSync(path.join(out, "manifest.json")));
  if (decoded._tag === "bad") throw new Error(decoded.why);
  return decoded.list;
};
// Each file of a tool's newest version, archives and source.
const newest = (list: Manifest) =>
  Object.values(list.tools).flatMap((t) => {
    const v = t.versions[0]!;
    return [...Object.values(v.platforms), ...(v.source === undefined ? [] : [v.source])];
  });

let served = "";
beforeAll(async () => {
  fs.writeFileSync(own, "own 1\n");
  served = await build(inputs());
});

// `tool`'s archive is named in SOURCES.txt, so a new one repacks its source.
const toolAnew = ["check /tool-1.0-src.tar.gz", "get /tool-1.0", "get /tool-1.0-src.tar.gz"];
it.each<{ case: string; change?: Change; own?: string; spoil?: true; fetched: Array<string> }>([
  { case: "nothing", fetched: [] },
  { case: "a bump of one tool", change: { other: "2.1" }, fetched: ["get /other-2.1"] },
  { case: "a pin's kept files", change: { keepAll: true }, fetched: toolAnew },
  { case: "an added file's content", own: "own 2\n", fetched: toolAnew },
  {
    case: "a source's note",
    change: { note: "Built from the tarball, as its README says." },
    fetched: ["check /tool-1.0-src.tar.gz", "get /tool-1.0-src.tar.gz"],
  },
  { case: "a host's archive of other bytes", spoil: true, fetched: ["get /tool-1.0"] },
])(
  "a build on the hosts' last one fetches only what $case changes, and lists and writes what a build from nothing does",
  async ({ change, own: content, spoil, fetched }) => {
    let previous = served;
    if (spoil !== undefined) {
      previous = path.join(tempFolder("spoilt"), "served");
      fs.cpSync(served, previous, { recursive: true });
      const archive = fs.readdirSync(previous).find((f) => f.startsWith("tool-1.0-linux-x64-"))!;
      fs.writeFileSync(path.join(previous, archive), "other bytes");
    }
    if (content !== undefined) fs.writeFileSync(own, content);
    asked.length = 0;
    const out = await build(inputs(change), previous).finally(() => {
      if (content !== undefined) fs.writeFileSync(own, "own 1\n");
    });
    expect(asked.sort()).toEqual(fetched);

    if (content !== undefined) fs.writeFileSync(own, content);
    const fresh = await build(inputs(change)).finally(() => fs.writeFileSync(own, "own 1\n"));
    const made = listOf(out);
    for (const [tool, t] of Object.entries(listOf(fresh).tools))
      expect(made.tools[tool]?.versions[0], tool).toEqual(t.versions[0]);
    for (const f of newest(listOf(fresh)))
      expect(fs.readFileSync(path.join(out, fileOf(f.url)))).toEqual(
        fs.readFileSync(path.join(fresh, fileOf(f.url))),
      );
  },
);

it("checks every source part it will pack before fetching anything else, and fails naming each part that can't be fetched", async () => {
  asked.length = 0;
  await expect(build(inputs({ part: "gone.tar.gz" }))).rejects.toThrow(/gone\.tar\.gz: HTTP 404/);
  expect(asked.filter((a) => !a.startsWith("check"))).toEqual([]);
});
