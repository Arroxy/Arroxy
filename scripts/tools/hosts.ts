// The hosts the release files go to: a store on Arroxy's own server
// (`store.ts`), which serves the update feed and the tools, and one release
// of a GitHub repository, the tools' other host.  Each is a folder of files
// by name; neither is trusted by cores, which check every file against the
// signed list or the feed's hashes.

import * as crypto from "node:crypto";
import { decodeList, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { verify } from "../../packages/manifest/src/sign.ts";

/** What a host holds under one name, as its own listing says. */
export interface Held {
  readonly size: number;
  readonly sha256?: string; // hex
}

/**
 * A host as the publish script uses it.  `url` is the public folder cores
 * fetch from, as the list's `hosts` names it.  `get` reads through the
 * host's own access, `served` through `url`, as a core does; each answers
 * undefined only when the host says it has no such file, and any other
 * failure throws.
 */
export interface Host {
  readonly url: string;
  readonly files: () => Promise<ReadonlyMap<string, Held>>;
  readonly get: (name: string) => Promise<Uint8Array | undefined>;
  readonly served: (name: string) => Promise<Uint8Array | undefined>;
  readonly put: (name: string, bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  readonly remove: (name: string) => Promise<void>;
}

/** Whether `held` is these bytes; a listing with no hash never is. */
export const holds = (held: Held | undefined, bytes: Uint8Array): boolean => {
  if (held === undefined || held.size !== bytes.length) return false;
  return held.sha256 !== undefined && held.sha256 === hex("sha256", bytes);
};

const hex = (algorithm: string, bytes: Uint8Array | string) =>
  crypto.createHash(algorithm).update(bytes).digest("hex");

/**
 * `fetch`, sent once more when the first went unanswered because its
 * connection was gone: one a network forgot while the process sat idle
 * (a NAT drops a connection idle for minutes without telling either end) and
 * the pool handed out again.  Only an error that comes before any status
 * read is retried, and the second send starts the body from its first byte;
 * a host may still have acted on the first, so every request sent through
 * here must be safe to repeat: a store put is checked by size and SHA-256, a
 * remove succeeds whether the file is there or not, and a GitHub upload that
 * landed makes the repeat fail as `already_exists`, which a publish run again
 * repairs.
 */
const send = (url: string | URL, init?: RequestInit): Promise<Response> =>
  fetch(url, init).catch((e: unknown) => {
    const code = (e instanceof Error && (e.cause as { code?: unknown } | undefined)?.code) || "";
    if (!["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CLOSED"].includes(String(code)))
      throw e;
    return fetch(url, init);
  });

const failed = async (what: string, res: Response) =>
  new Error(`${what}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);

// A file as a core fetches it from the public folder `url`; a name's `/`
// separates folders.  It asks for the bytes as stored, since a web server
// may compress what a client accepts, and refuses a compressed answer: a
// check of what is served must see the file's own bytes.
const fetchServed = async (url: string, name: string) => {
  const res = await send(`${url}/${name.split("/").map(encodeURIComponent).join("/")}`, {
    redirect: "follow",
    headers: { "cache-control": "no-cache", "accept-encoding": "identity" },
  });
  if (res.status === 404) return undefined;
  if (!res.ok) throw await failed(`${url}/${name}`, res);
  const encoding = res.headers.get("content-encoding");
  if (encoding !== null && encoding !== "identity")
    throw new Error(`${url}/${name}: served with content-encoding ${encoding}, not as stored`);
  return new Uint8Array(await res.arrayBuffer());
};

/** Whether the public folder `url` serves `name` at `size`, by its answer alone. */
export const serves = async (url: string, name: string, size: number): Promise<boolean> => {
  const res = await send(`${url}/${name}`, {
    method: "HEAD",
    redirect: "follow",
    headers: { "cache-control": "no-cache", "accept-encoding": "identity" },
  });
  if (res.status === 404) return false;
  if (!res.ok) throw await failed(`${url}/${name}`, res);
  return Number(res.headers.get("content-length")) === size;
};

/** A host read only through its public folder `url`, as a core reads it. */
export const servedHost = (url: string): Pick<Host, "url" | "get"> => ({
  url,
  get: (name) => fetchServed(url, name),
});

/**
 * Runs one store request (`store.ts`'s words) with `input` as its bytes,
 * answering its exit code and output; how it reaches the store is the
 * caller's, over HTTPS for a real one.
 */
export type StoreRun = (
  request: string,
  input?: Uint8Array,
) => Promise<{ readonly status: number; readonly stdout: Buffer; readonly stderr: string }>;

/**
 * A run over HTTPS to the store server (`store-server.ts`) behind `url`,
 * with `token`, which reaches that store alone.  The token never goes over
 * plain HTTP, but to this machine's loopback, nor follows a redirect; an
 * answer the store server didn't give, such as a web server's own 404,
 * throws rather than reads as no file.
 */
export const httpRun = (o: { readonly url: string; readonly token: string }): StoreRun => {
  const at = new URL(`${o.url.replace(/\/*$/, "")}/.store/`);
  if (at.protocol !== "https:" && at.hostname !== "127.0.0.1")
    throw new Error(`${o.url}: a store is reached over https only`);
  return async (request, input) => {
    const what = `${at.origin}/.store/ ${request.split(" ").slice(0, 2).join(" ")}`;
    // A server that refuses a put mid-body closes the connection, which
    // fetch reports without the request; this names it.
    const res = await send(at, {
      method: "POST",
      redirect: "error",
      headers: { authorization: `Bearer ${o.token}`, "store-request": request },
      ...(input === undefined ? {} : { body: Buffer.from(input) }),
    }).catch((e: unknown) => {
      throw new Error(
        `${what}: ${String(e instanceof Error && e.cause !== undefined ? e.cause : e)}`,
        {
          cause: e,
        },
      );
    });
    const exit = res.headers.get("store-exit");
    if (exit === null || !/^\d+$/.test(exit)) throw await failed(what, res);
    const status = Number(exit);
    const body = Buffer.from(await res.arrayBuffer());
    return status === 0
      ? { status, stdout: body, stderr: "" }
      : { status, stdout: Buffer.alloc(0), stderr: body.toString() };
  };
};

/**
 * A store (`store.ts`) reached through `run`, served to cores at `url`.
 * Its listing gives each file's SHA-256; a put sends the size and SHA-256
 * the store checks before the file replaces the one served.
 */
export const store = (o: { readonly url: string; readonly run: StoreRun }): Host => {
  const ask = async (request: string, input?: Uint8Array, absent?: number) => {
    const r = await o.run(request, input);
    if (r.status === absent) return undefined;
    if (r.status !== 0)
      throw new Error(
        `${o.url}: ${request.split(" ").slice(0, 2).join(" ")}: ${r.stderr.trim() || `exit ${r.status}`}`,
      );
    return r.stdout;
  };
  return {
    url: o.url,
    files: async () => {
      const held = new Map<string, Held>();
      for (const line of (await ask("list"))?.toString().split("\n") ?? []) {
        const [sha256, size, name] = line.split(" ");
        if (sha256 !== undefined && size !== undefined && name !== undefined)
          held.set(name, { size: Number(size), sha256 });
      }
      return held;
    },
    get: async (name) => {
      const bytes = await ask(`get ${name}`, undefined, 3);
      return bytes === undefined ? undefined : new Uint8Array(bytes);
    },
    served: (name) => fetchServed(o.url, name),
    put: async (name, bytes) => {
      await ask(`put ${name} ${bytes.length} ${hex("sha256", bytes)}`, bytes);
    },
    remove: async (name) => {
      await ask(`remove ${name}`);
    },
  };
};

/**
 * One release of a GitHub repository, which must exist, served to cores at
 * its download folder.  An asset can't be overwritten, so a changed one is
 * deleted and uploaded again.  An upload GitHub refuses fails with GitHub's
 * answer.  `endpoints` replaces GitHub's API, upload and download origins,
 * as a test's fake GitHub does.
 */
export const githubRelease = (o: {
  readonly repo: string; // owner/name
  readonly tag: string;
  readonly token: string;
  readonly endpoints?: { readonly api: string; readonly uploads: string; readonly web: string };
}): Host => {
  const at = o.endpoints ?? {
    api: "https://api.github.com",
    uploads: "https://uploads.github.com",
    web: "https://github.com",
  };
  const api = `${at.api}/repos/${o.repo}`;
  const headers = {
    authorization: `Bearer ${o.token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  const url = `${at.web}/${o.repo}/releases/download/${o.tag}`;
  let release: Promise<number> | undefined;
  const releaseId = () =>
    (release ??= (async () => {
      const res = await send(`${api}/releases/tags/${encodeURIComponent(o.tag)}`, { headers });
      if (!res.ok) throw await failed(`${o.repo} release ${o.tag}`, res);
      return ((await res.json()) as { readonly id: number }).id;
    })());
  const assets = async () => {
    const id = await releaseId();
    const all: Array<{ id: number; name: string; size: number; digest?: string | null }> = [];
    for (let page = 1; ; page++) {
      const res = await send(`${api}/releases/${id}/assets?per_page=100&page=${page}`, {
        headers,
      });
      if (!res.ok) throw await failed(`${o.repo} assets`, res);
      const got = (await res.json()) as typeof all;
      all.push(...got);
      if (got.length < 100) return all;
    }
  };
  const remove = async (name: string) => {
    for (const a of (await assets()).filter((a) => a.name === name)) {
      const res = await send(`${api}/releases/assets/${a.id}`, { method: "DELETE", headers });
      if (!res.ok && res.status !== 404) throw await failed(`${o.repo}/${name}: delete`, res);
    }
  };
  return {
    url,
    files: async () =>
      new Map(
        (await assets()).map((a) => [
          a.name,
          {
            size: a.size,
            ...(a.digest?.startsWith("sha256:") ? { sha256: a.digest.slice(7) } : {}),
          },
        ]),
      ),
    get: (name) => fetchServed(url, name),
    served: (name) => fetchServed(url, name),
    put: async (name, bytes) => {
      await remove(name);
      const upload = async (as: string, body: Uint8Array<ArrayBuffer>) =>
        send(
          `${at.uploads}/repos/${o.repo}/releases/${await releaseId()}/assets?name=${encodeURIComponent(as)}`,
          {
            method: "POST",
            headers: { ...headers, "content-type": "application/octet-stream" },
            body,
          },
        );
      const res = await upload(name, bytes).catch(async (e: unknown) => {
        // GitHub refuses an upload (a token that can't write, say) before
        // reading its body and closes the connection, which fetch reports as
        // a failed write without the answer; a one-byte upload, sent whole
        // before the answer, gets it.
        // Whatever the probe meets, the upload's own failure is what's
        // reported unless GitHub answered the probe with a refusal.
        const cause = String(e instanceof Error && e.cause !== undefined ? e.cause : e);
        const lost = new Error(`${o.repo}/${name}: upload: ${cause}`, { cause: e });
        const asked = await remove(PROBE)
          .then(() => upload(PROBE, new Uint8Array(1)))
          .catch(() => undefined);
        if (asked !== undefined && !asked.ok)
          throw await failed(`${o.repo}/${name}: upload`, asked);
        if (asked !== undefined) await remove(PROBE).catch(() => {});
        throw lost;
      });
      if (!res.ok) throw await failed(`${o.repo}/${name}: upload`, res);
    },
    remove,
  };
};

/**
 * The file a publish puts on each host and removes again before it writes
 * anything else, so a host it can't write to is known with the host's answer.
 * No list names it.
 */
export const PROBE = "publish-probe";

/** The list's file and its detached signature's, on every host and in a package. */
export const LIST = "manifest.json";
export const SIG = "manifest.json.sig";

/**
 * The newest list any of `hosts` serves that checks against `publicKey`,
 * with its bytes and signature; none when no host serves one.  A host whose
 * list doesn't check is passed over, as cores pass it over, so a publish cut
 * short between a list and its signature can run again; throws when every
 * list served fails to check.
 */
export const published = async (
  hosts: ReadonlyArray<Pick<Host, "url" | "get">>,
  publicKey: string,
  log: (line: string) => void,
) => {
  let newest: { list: Manifest; bytes: Uint8Array; sig: Uint8Array } | undefined;
  let unchecked = 0;
  for (const host of hosts) {
    const bytes = await host.get(LIST);
    if (bytes === undefined) continue;
    const sig = await host.get(SIG);
    const decoded = decodeList(bytes);
    if (sig === undefined || !verify(bytes, sig, publicKey) || decoded._tag === "bad") {
      log(`${host.url}: its list doesn't check against the key cores ship; passed over`);
      unchecked++;
      continue;
    }
    if (newest === undefined || decoded.list.sequence > newest.list.sequence)
      newest = { list: decoded.list, bytes, sig };
  }
  if (newest === undefined && unchecked > 0)
    throw new Error("no host serves a list signed by the key cores ship");
  return newest;
};
