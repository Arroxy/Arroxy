import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { releaseHost } from "./release-host.ts";

// Hand-written fakes of the two hosts' release APIs, each modeled on its
// documentation: GitHub's REST API (releases and release assets, version
// 2022-11-28: uploads go to the release's `upload_url` as the raw body, an
// asset's bytes come from its API route only with `Accept:
// application/octet-stream`, lists page at most 100 and name the next page
// in `Link`) and Forgejo's
// (`/api/v1`, uploads as the multipart field `attachment`, bytes from the
// asset's `browser_download_url`, assets under their release and listed
// whole, ignoring any page asked for).
interface Stored {
  readonly id: number;
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const fakeHost = (github: boolean) => {
  const assets = new Map<number, Stored>();
  let next = 1;
  let release:
    | { id: number; tag_name: string; target_commitish: string; draft: boolean; upload_url: string }
    | undefined;
  const api = github ? "https://api.github.com/repos/o/r" : "https://forge.test/api/v1/repos/o/r";
  const meta = (a: Stored) => ({
    id: a.id,
    name: a.name,
    size: a.bytes.length,
    browser_download_url: `https://forge.test/o/r/releases/download/t/${a.name}`,
    ...(github
      ? { digest: `sha256:${crypto.createHash("sha256").update(a.bytes).digest("hex")}` }
      : {}),
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const auth = headers.get("Authorization");
    if (auth !== (github ? "Bearer t0ken" : "token t0ken")) return json({}, 401);
    const route = `${url.origin}${url.pathname}`;
    const page = Number(url.searchParams.get("page") ?? "1");
    const size = Number(url.searchParams.get(github ? "per_page" : "limit") ?? "30");
    if (method === "POST" && route === `${api}/releases`) {
      const body = JSON.parse(String(init?.body)) as {
        tag_name: string;
        target_commitish: string;
        draft?: boolean;
      };
      release = {
        id: 9,
        tag_name: body.tag_name,
        target_commitish: body.target_commitish,
        draft: body.draft === true,
        upload_url: "https://uploads.github.com/repos/o/r/releases/9/assets{?name,label}",
      };
      return json(release, 201);
    }
    if (github && method === "GET" && route === `${api}/releases/9` && release !== undefined)
      return json(release);
    if (method === "DELETE" && route === `${api}/releases/9` && release !== undefined) {
      release = undefined;
      assets.clear();
      return new Response(null, { status: 204 });
    }
    // Both list drafts to a writer.
    if (method === "GET" && route === `${api}/releases`)
      return json(release === undefined ? [] : [release]);
    const store = (name: string, bytes: Uint8Array<ArrayBuffer>) => {
      const a = { id: next++, name, bytes };
      assets.set(a.id, a);
      return json(meta(a), 201);
    };
    if (
      github &&
      method === "POST" &&
      route === "https://uploads.github.com/repos/o/r/releases/9/assets"
    )
      return store(
        url.searchParams.get("name") ?? "",
        new Uint8Array(await new Response(init?.body).arrayBuffer()),
      );
    if (!github && method === "POST" && route === `${api}/releases/9/assets`) {
      // A body built from FormData reads back as the multipart form fetch sends.
      const file = (await new Response(init?.body).formData()).get("attachment") as File | null;
      if (file === null) return json({ message: "attachment is required" }, 400);
      return store(file.name, new Uint8Array(await file.arrayBuffer()));
    }
    if (method === "GET" && route === `${api}/releases/9/assets`) {
      if (!github) return json([...assets.values()].map(meta));
      const all = [...assets.values()];
      const per = Math.min(size, 100);
      const res = json(all.slice((page - 1) * per, page * per).map(meta));
      if (page * per < all.length) {
        const next = new URL(url);
        next.searchParams.set("page", String(page + 1));
        res.headers.set("Link", `<${next.href}>; rel="next"`);
      }
      return res;
    }
    const byId = (m: RegExpExecArray | null) => assets.get(Number(m?.[1]));
    const githubAsset = byId(/^\/repos\/o\/r\/releases\/assets\/(\d+)$/.exec(url.pathname));
    const forgejoAsset = byId(
      /^\/api\/v1\/repos\/o\/r\/releases\/9\/assets\/(\d+)$/.exec(url.pathname),
    );
    const asset = github ? githubAsset : forgejoAsset;
    if (asset !== undefined && method === "GET")
      return github && headers.get("Accept") === "application/octet-stream"
        ? new Response(asset.bytes)
        : json(meta(asset));
    if (asset !== undefined && method === "DELETE") {
      assets.delete(asset.id);
      return new Response(null, { status: 204 });
    }
    const download = /^\/o\/r\/releases\/download\/t\/(.+)$/.exec(url.pathname);
    if (!github && download !== null && method === "GET") {
      const a = [...assets.values()].find((x) => x.name === download[1]);
      if (a !== undefined) return new Response(a.bytes);
    }
    return json({ message: "Not Found" }, 404);
  };
  return { fetch: fetch as typeof globalThis.fetch, assets };
};

describe("a release's host", () => {
  it.each([
    { host: "GitHub", github: true, env: {} },
    { host: "Forgejo", github: false, env: { GITHUB_SERVER_URL: "https://forge.test" } },
  ])(
    "makes a draft on $host, found by its tag, and keeps its files: each uploaded is listed, every page of them, with GitHub's digest, reads back as uploaded, replaces one of its name uploaded again, and is gone once removed; dropped, the draft is gone",
    async ({ github, env }) => {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy release host "));
      onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
      const fake = fakeHost(github);
      const host = releaseHost(
        { ...env, GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "t0ken" },
        fake.fetch,
      );
      expect(host.github).toBe(github);
      const id = await host.draft({ tag: "t", commit: "c", name: "t", body: "" });
      expect(await host.byTag("t")).toEqual({
        id,
        tag: "t",
        commit: "c",
        draft: true,
        immutable: false,
      });
      const names = Array.from({ length: 101 }, (_, i) => `file-${String(i).padStart(3, "0")}`);
      for (const name of names) {
        fs.writeFileSync(path.join(folder, name), `bytes of ${name}`);
        await host.upload(id, name, path.join(folder, name));
      }

      const listed = await host.assets(id);
      expect(listed.map((a) => a.name)).toEqual(names);
      const last = listed.at(-1)!;
      expect(last.sha256).toBe(
        github
          ? crypto.createHash("sha256").update(`bytes of ${last.name}`).digest("hex")
          : undefined,
      );
      expect(new TextDecoder().decode(await host.read(id, last))).toBe(`bytes of ${last.name}`);
      fs.writeFileSync(path.join(folder, last.name), "bytes again");
      await host.upload(id, last.name, path.join(folder, last.name));
      const again = (await host.assets(id)).filter((a) => a.name === last.name);
      expect(again).toHaveLength(1);
      expect(new TextDecoder().decode(await host.read(id, again[0]!))).toBe("bytes again");
      await host.remove(id, again[0]!);
      expect((await host.assets(id)).map((a) => a.name)).toEqual(names.slice(0, -1));
      await host.drop(id);
      expect(await host.byTag("t")).toBeUndefined();
    },
  );
});
