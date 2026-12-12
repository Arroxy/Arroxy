// The feed's server, on loopback with a temp folder.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Feed, serveFeed } from "../src/serveFeed.ts";

let feed: Feed | undefined;
afterEach(async () => void (await feed?.close()));

const served = async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gate-feed-"));
  fs.writeFileSync(path.join(folder, "latest.yml"), "version: 1.0.0\n");
  fs.mkdirSync(path.join(folder, "..", outside), { recursive: true });
  fs.writeFileSync(path.join(folder, "..", outside, "secret"), "no");
  feed = await serveFeed(folder, "127.0.0.1", 0);
  return feed.url;
};
const outside = `gate-feed-outside-${process.pid}`;

describe("the update feed", () => {
  it("answers the candidate's files at /feed/, whole or by range as a resumed download asks, and nothing outside the folder", async () => {
    const url = await served();
    expect(await (await fetch(`${url}latest.yml`)).text()).toBe("version: 1.0.0\n");
    const part = await fetch(`${url}latest.yml`, { headers: { range: "bytes=9-" } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("1.0.0\n");
    expect((await fetch(`${url}missing.yml`)).status).toBe(404);
    expect((await fetch(`${url}%2E%2E%2F${outside}/secret`)).status).toBe(404);
    expect((await fetch(url.replace("/feed/", "/other/"))).status).toBe(404);
    // Paths no file can have answer 404 and leave the server up.
    expect((await fetch(`${url}%E0`)).status).toBe(404);
    expect((await fetch(`${url}latest.yml/x`)).status).toBe(404);
    expect(await (await fetch(`${url}latest.yml`)).text()).toBe("version: 1.0.0\n");
  });
});
