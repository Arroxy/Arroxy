import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { githubRelease } from "./hosts.ts";

const servers: Array<http.Server> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

// A hand-written fake of GitHub's release API.  `refuse` is modeled on its
// answer to an upload with a token that can read the repository but not
// write to it: a 403 sent at once, the connection closed with the body
// unread.  `lose` drops every upload of more than one byte unanswered, as a
// network that fails mid-upload would, and takes a one-byte one.
const fakeGitHub = async (mode: "refuse" | "lose") => {
  const assets = new Map<number, string>();
  let next = 1;
  const server = http.createServer((req, res) => {
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/repos/o/r/releases/tags/tools")
      json(200, { id: 7 });
    else if (req.method === "GET" && url.pathname === "/repos/o/r/releases/7/assets")
      json(
        200,
        [...assets].map(([id, name]) => ({ id, name, size: 1 })),
      );
    else if (req.method === "DELETE" && url.pathname.startsWith("/repos/o/r/releases/assets/")) {
      assets.delete(Number(url.pathname.split("/").pop()));
      res.writeHead(204).end();
    } else if (req.method === "POST" && url.pathname === "/repos/o/r/releases/7/assets") {
      if (mode === "refuse") {
        res.on("finish", () => req.socket.destroy());
        json(403, { message: "Resource not accessible by personal access token" });
      } else if (Number(req.headers["content-length"]) > 1) req.socket.destroy();
      else
        req.resume().on("end", () => {
          assets.set(next, url.searchParams.get("name") ?? "");
          json(201, { id: next++ });
        });
    } else json(404, { message: "Not Found" });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    assets,
    host: githubRelease({
      repo: "o/r",
      tag: "tools",
      token: "t",
      endpoints: { api: at, uploads: at, web: at },
    }),
  };
};

it("a GitHub upload refused before its body is read fails with GitHub's answer", async () => {
  const gh = await fakeGitHub("refuse");
  await expect(
    gh.host.put("yt-dlp-1-darwin-arm64.tar.br", new Uint8Array(64 << 20)),
  ).rejects.toThrow(
    "o/r/yt-dlp-1-darwin-arm64.tar.br: upload: HTTP 403 " +
      '{"message":"Resource not accessible by personal access token"}',
  );
});

it("a GitHub upload lost on the way fails with its own network error, and leaves no file on the release", async () => {
  const gh = await fakeGitHub("lose");
  await expect(
    gh.host.put("yt-dlp-1-darwin-arm64.tar.br", new Uint8Array(64 << 20)),
  ).rejects.toThrow(/^o\/r\/yt-dlp-1-darwin-arm64\.tar\.br: upload: \w*Error/);
  expect([...gh.assets.values()]).toEqual([]);
});
