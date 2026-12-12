// The real gallery-dl and yt-dlp, asked which sites each reads: no link both
// tools read goes without a site rule, so no tool update makes the ladder
// (ARCHITECTURE.md, Engines, "The resolver inside Sites") hand a site to
// gallery-dl that yt-dlp served before, unnoticed.  gallery-dl's own example
// link of each of its extractors is asked of yt-dlp with its generic reader
// off, through a proxy of the test's own that hangs up on every request, so
// the answer comes before any request leaves the machine: "No suitable extractor" says yt-dlp doesn't read it, anything
// else that it does.  Only CI and the arroxy dev sandbox run it, never a
// developer's own computer, since the tools are downloaded binaries:
// `ARROXY_DEV_TOOLS` names the dev tools cache that `scripts/tools/build.ts`
// made.  Without it the suite fails, never skips.

import { execFile } from "node:child_process";
import * as net from "node:net";
import { promisify } from "node:util";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, expect, it } from "@effect/vitest";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { siteRules } from "../src/sites.ts";

// gallery-dl's command: its own file, or where it is packed in a Python
// runtime (an Intel Mac and Linux on arm64), that runtime running it as the
// engine does.
let gdl: ReadonlyArray<string>;
let ytdlp: string;

beforeAll(async () => {
  const g = await unpackDevTool("gallery-dl", tempFolder("gallery-dl"));
  const y = await unpackDevTool("yt-dlp", tempFolder("yt-dlp"));
  const own = g.files["gallery-dl"];
  const python = g.files["python"];
  if (own === undefined && python === undefined)
    throw new Error("this machine's gallery-dl build holds neither its own file nor a Python");
  gdl = own !== undefined ? [own] : [python!, "-I", "-m", "gallery_dl"];
  ytdlp = y.files["yt-dlp"]!;
});

const run = async (file: string, args: ReadonlyArray<string>) => {
  try {
    const { stdout, stderr } = await promisify(execFile)(file, [...args], {
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
    return `${stdout}${stderr}`;
  } catch (e) {
    // yt-dlp exits 1 when any link fails, which most do here.
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
    return `${stdout}${stderr}`;
  }
};

it("no host both gallery-dl and yt-dlp read goes without a site rule", async () => {
  const listed = await run(gdl[0]!, [...gdl.slice(1), "--list-extractors"]);
  const examples = [...listed.matchAll(/^Example : (https?:\/\/\S+)$/gm)].map((m) => m[1]!);
  expect(examples.length).toBeGreaterThan(500);
  const asked = path.join(tempFolder("overlap"), "examples.txt");
  fs.writeFileSync(asked, examples.join("\n"));
  // A proxy that hangs up at once: a refused connection takes seconds to
  // fail on Windows.
  const hangup = net.createServer((c) => c.destroy());
  await new Promise<void>((resolve) => hangup.listen(0, "127.0.0.1", resolve));
  const port = (hangup.address() as net.AddressInfo).port;
  const answer = await run(ytdlp, [
    "--use-extractors",
    "default,-generic",
    "--no-cache-dir",
    "--ignore-config",
    "--proxy",
    `http://127.0.0.1:${port}`,
    "--retries",
    "0",
    "--extractor-retries",
    "0",
    "--socket-timeout",
    "3",
    "-s",
    "-a",
    asked,
  ]).finally(() => hangup.close());
  const unread = new Set(
    [...answer.matchAll(/No suitable extractor found for URL (\S+)/g)].map((m) => m[1]!),
  );
  // yt-dlp must have answered for most of them, or the run found nothing out.
  expect(unread.size).toBeGreaterThan(examples.length / 2);
  const rules = siteRules({ fixture: false });
  const unsettled = examples
    .filter((link) => !unread.has(link))
    .flatMap((link) => {
      const known = rules.recognize(link);
      // A site with a rule is keyed by its id, a generic one by its host.
      return known._tag === "link" && !known.site.includes(".") ? [] : [new URL(link).host];
    });
  expect([...new Set(unsettled)].sort()).toEqual([]);
});
