// The releases the release build leaves its files on (`release-build.ts`),
// through one API whichever host holds them: GitHub, where a release is
// built and signed, or the private Forgejo, whose keyless dry runs
// serve until the history rewrite.  Forgejo's release API copies GitHub's
// but for where an asset is uploaded, read and deleted.  GitHub serves an
// asset's bytes, a draft's included, through a redirect that fetch follows
// without the token; Forgejo at the asset's download link, with it.
//
// Imports only Node's own modules, so the steps that use it run on a
// runner that installed no packages.

import * as fs from "node:fs";

/** A file on a release; `sha256` is the host's own digest of it, where it keeps one (GitHub). */
export interface Asset {
  readonly id: number;
  readonly name: string;
  readonly size: number;
  readonly sha256?: string;
}

/** A release, draft or published. */
export interface Release {
  readonly id: number;
  readonly tag: string;
  readonly draft: boolean;
  /** Whether it is published for checks only: the host never names it the latest release. */
  readonly prerelease: boolean;
  /** The commit its tag names, or will name once it is published. */
  readonly commit: string;
  /** Whether the host locks its tag and files for good (GitHub's immutable releases). */
  readonly immutable: boolean;
}

/**
 * A repository's releases.  Every call throws on any answer but the one
 * it reads, naming the host, the route and the status.
 */
export interface ReleaseHost {
  /**
   * Whether this is GitHub, the host that signs, attests and keeps
   * immutable releases; Forgejo makes only keyless dry runs, so
   * the steps that publish refuse it.
   */
  readonly github: boolean;
  /** Makes a draft of `commit` that will be tagged `tag` when published, answering its id; a draft makes no tag. */
  readonly draft: (o: {
    readonly tag: string;
    readonly commit: string;
    readonly name: string;
    readonly body: string;
  }) => Promise<number>;
  /**
   * The release whose tag is `tag`, once published, else the newest draft
   * that will be tagged `tag`.
   */
  readonly byTag: (tag: string) => Promise<Release | undefined>;
  /** Whether tag `tag` exists, made by a published release or pushed. */
  readonly tagExists: (tag: string) => Promise<boolean>;
  /** Every file on release `release`. */
  readonly assets: (release: number) => Promise<ReadonlyArray<Asset>>;
  /**
   * Puts `file` on release `release` as `name`, replacing a file of that
   * name, so a job run again uploads again.
   */
  readonly upload: (release: number, name: string, file: string) => Promise<void>;
  /** Asset `asset`'s bytes, whole in memory. */
  readonly read: (release: number, asset: Asset) => Promise<Uint8Array>;
  readonly remove: (release: number, asset: Asset) => Promise<void>;
  /** Deletes release `release` with its files; a draft has made no tag, so none is left. */
  readonly drop: (release: number) => Promise<void>;
}

type Fetch = typeof fetch;

const need = (env: NodeJS.ProcessEnv, name: string): string => {
  const v = env[name];
  if (v === undefined || v === "") throw new Error(`${name} is not set`);
  return v;
};

interface RawAsset {
  readonly id: number;
  readonly name: string;
  readonly size: number;
  readonly digest?: string | null;
  readonly browser_download_url: string;
}

interface RawRelease {
  readonly id: number;
  readonly tag_name: string;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly immutable?: boolean;
  readonly target_commitish: string;
  readonly upload_url?: string;
}

const PAGE = 100;

/**
 * The host the environment names: a Forgejo job's own server, or GitHub
 * when `GITHUB_SERVER_URL` is GitHub's or unset (a run on this machine).
 * `GITHUB_REPOSITORY` is the repository and `GITHUB_TOKEN` the token.
 */
export const releaseHost = (
  env: NodeJS.ProcessEnv = process.env,
  get: Fetch = fetch,
): ReleaseHost => {
  const server = env.GITHUB_SERVER_URL ?? "https://github.com";
  const github = server === "https://github.com";
  const repo = need(env, "GITHUB_REPOSITORY");
  const token = need(env, "GITHUB_TOKEN");
  const base = github
    ? `${env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}`
    : `${server}/api/v1/repos/${repo}`;
  const where = github ? "GitHub" : "Forgejo";
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    Authorization: github ? `Bearer ${token}` : `token ${token}`,
    Accept: github ? "application/vnd.github+json" : "application/json",
    ...(github ? { "X-GitHub-Api-Version": "2022-11-28" } : {}),
    ...extra,
  });
  const call = async (
    route: string,
    init: {
      method?: string;
      body?: NonNullable<RequestInit["body"]>;
      headers?: Record<string, string>;
    } = {},
    ok: (status: number) => boolean = (s) => s >= 200 && s < 300,
  ): Promise<Response> => {
    const url =
      route.startsWith("https://") || route.startsWith("http://") ? route : `${base}${route}`;
    const res = await get(url, { ...init, headers: headers(init.headers) });
    if (!ok(res.status))
      throw new Error(
        `${where} answered ${res.status} to ${init.method ?? "GET"} ${route}: ${await res.text()}`,
      );
    return res;
  };
  const json = async <T>(route: string) => (await (await call(route)).json()) as T;
  // Each host clamps the page size it is asked for and names the next
  // page in its `Link` header, so the pages are followed by that alone.
  const pages = async <T>(route: string): Promise<ReadonlyArray<T>> => {
    const all: Array<T> = [];
    const join = route.includes("?") ? "&" : "?";
    let next: string | undefined = `${route}${join}${github ? "per_page" : "limit"}=${PAGE}`;
    while (next !== undefined) {
      const res = await call(next);
      all.push(...((await res.json()) as ReadonlyArray<T>));
      next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1];
    }
    return all;
  };
  const release = (r: RawRelease): Release => ({
    id: r.id,
    tag: r.tag_name,
    draft: r.draft,
    prerelease: r.prerelease,
    commit: r.target_commitish,
    immutable: r.immutable === true,
  });
  const asset = (a: RawAsset): Asset => ({
    id: a.id,
    name: a.name,
    size: a.size,
    ...(typeof a.digest === "string" && a.digest.startsWith("sha256:")
      ? { sha256: a.digest.slice("sha256:".length) }
      : {}),
  });
  // Forgejo lists a release's assets whole, with no pages.
  const assets = async (id: number) =>
    (github
      ? await pages<RawAsset>(`/releases/${id}/assets`)
      : await json<ReadonlyArray<RawAsset>>(`/releases/${id}/assets`)
    ).map(asset);
  const remove = async (id: number, a: Asset) => {
    await call(github ? `/releases/assets/${a.id}` : `/releases/${id}/assets/${a.id}`, {
      method: "DELETE",
    });
  };
  return {
    github,
    draft: async (o) => {
      const res = await call("/releases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tag_name: o.tag,
          target_commitish: o.commit,
          name: o.name,
          body: o.body,
          draft: true,
        }),
      });
      return ((await res.json()) as RawRelease).id;
    },
    byTag: async (tag) => {
      const found = (await pages<RawRelease>("/releases"))
        .filter((r) => r.tag_name === tag)
        .sort((a, b) => Number(a.draft) - Number(b.draft) || b.id - a.id)[0];
      return found === undefined ? undefined : release(found);
    },
    tagExists: async (tag) =>
      (
        await call(
          github ? `/git/ref/tags/${encodeURIComponent(tag)}` : `/tags/${encodeURIComponent(tag)}`,
          {},
          (s) => s === 200 || s === 404,
        )
      ).status === 200,
    assets,
    upload: async (id, name, file) => {
      const old = (await assets(id)).find((a) => a.name === name);
      if (old !== undefined) await remove(id, old);
      const blob = await fs.openAsBlob(file);
      if (github) {
        const { upload_url } = await json<RawRelease>(`/releases/${id}`);
        if (upload_url === undefined)
          throw new Error(`GitHub named no upload link for release ${id}`);
        await call(`${upload_url.replace(/\{.*\}$/, "")}?name=${encodeURIComponent(name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: blob,
        });
        return;
      }
      const form = new FormData();
      form.append("attachment", blob, name);
      await call(`/releases/${id}/assets?name=${encodeURIComponent(name)}`, {
        method: "POST",
        body: form,
      });
    },
    read: async (id, a) => {
      const res = github
        ? await call(`/releases/assets/${a.id}`, {
            headers: { Accept: "application/octet-stream" },
          })
        : await call((await json<RawAsset>(`/releases/${id}/assets/${a.id}`)).browser_download_url);
      return new Uint8Array(await res.arrayBuffer());
    },
    remove,
    drop: async (id) => {
      await call(`/releases/${id}`, { method: "DELETE" });
    },
  };
};
