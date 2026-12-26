// The run's artifacts over GitHub's v4 protocol, which Forgejo serves too:
// create, send the zip, finalize with its SHA-256; a signed address to
// download from.  Forgejo gives every job the token and address; GitHub gives
// them to actions alone (.github/actions/run-files).  The zip goes up as each
// server takes it: appended to on Forgejo, as an Azure blob's blocks on GitHub.
// Requests are in snake_case, as GitHub's own client sends them, which both
// take; answers are read in either spelling, camelCase from Forgejo and
// snake_case from GitHub.  GitHub gives a file's address only to who names the
// job that uploaded it, so a download asks for that first.  A
// workflow here can't use `actions/upload-artifact` or its download twin:
// the runner would fetch them anonymously from an instance that requires
// sign-in.  A file one job uploads reaches a later job of the same run on
// any runner, as the shell's native module goes from the Linux build to
// the Windows one (release.yml).
//
//   node scripts/ci-artifact.ts upload <name> <file>     the file, zipped, kept a week
//   node scripts/ci-artifact.ts download <name> <file>   that file, written to <file>

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

// One request's share of the zip, as `actions/upload-artifact` sends it, and
// of a download from GitHub.
const CHUNK = 8 * 1024 * 1024;
// One request's wait, so a server that stalls fails the step
// rather than holding the job to its own limit.
const TIMEOUT_MS = 120_000;

/**
 * A zip of `files`: a file already a zip, such as a trace, stored as it is,
 * anything else deflated.  No ZIP64, so the whole stays under 4 GiB and
 * 65,535 files.
 */
export const zip = (files: ReadonlyArray<{ readonly name: string; readonly data: Buffer }>) => {
  const locals: Array<Buffer> = [];
  const central: Array<Buffer> = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const stored = f.name.endsWith(".zip");
    const body = stored ? f.data : deflateRawSync(f.data);
    // Version 2.0, names in UTF-8 (bit 11), stored (0) or deflated (8),
    // dated 1980-01-01 00:00 in DOS time.
    const fields = (h: Buffer, at: number) => {
      h.writeUInt16LE(0x0800, at);
      h.writeUInt16LE(stored ? 0 : 8, at + 2);
      h.writeUInt16LE(0, at + 4);
      h.writeUInt16LE(0x21, at + 6);
      h.writeUInt32LE(crc32(f.data), at + 8);
      h.writeUInt32LE(body.length, at + 12);
      h.writeUInt32LE(f.data.length, at + 16);
      h.writeUInt16LE(name.length, at + 20);
    };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    fields(local, 6);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    fields(entry, 8);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    central.push(entry, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
};

export type Env = Readonly<Record<string, string | undefined>>;

const need = (env: Env, name: string) => {
  const v = env[name];
  if (v === undefined || v === "") throw new Error(`${name} is not set: run this in a CI job`);
  return v;
};

/**
 * The files of a zip `zip` made, each checked against its CRC-32; throws
 * on anything else, such as a download cut short.
 */
export const unzip = (bytes: Buffer) => {
  const whole = () => new Error("the artifact isn't a whole zip");
  // `zip` writes its end record last, with no comment after it.
  if (bytes.length < 22 || bytes.readUInt32LE(bytes.length - 22) !== 0x06054b50) throw whole();
  const files: Array<{ name: string; data: Buffer }> = [];
  let at = 0;
  for (; at + 30 <= bytes.length && bytes.readUInt32LE(at) === 0x04034b50;) {
    const method = bytes.readUInt16LE(at + 8);
    const crc = bytes.readUInt32LE(at + 14);
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    if (start + size > bytes.length) throw whole();
    const body = bytes.subarray(start, start + size);
    const name = bytes.toString("utf8", at + 30, at + 30 + nameLength);
    let data: Buffer;
    try {
      data = method === 0 ? Buffer.from(body) : inflateRawSync(body);
    } catch {
      throw new Error(`the artifact's ${name} is damaged`);
    }
    if (crc32(data) !== crc) throw new Error(`the artifact's ${name} is damaged`);
    files.push({ name, data });
    at = start + size;
  }
  // Its central directory, or its end with no file before it.
  const next = at + 4 <= bytes.length ? bytes.readUInt32LE(at) : undefined;
  if (next !== 0x02014b50 && next !== 0x06054b50) throw whole();
  return files;
};

const onGitHub = (env: Env) => env["GITHUB_SERVER_URL"] === "https://github.com";

/**
 * `fetch` and its whole answer, on GitHub sent up to five times, as its own
 * client does, when the answer doesn't come, breaks off or says to come back
 * (429, 5xx).  Forgejo is the runner's neighbour, where a failure is news, and
 * an upload it appended can't be sent twice.
 */
const send = async (env: Env, url: string, init: RequestInit = {}) => {
  for (let left = onGitHub(env) ? 4 : 0, wait = 1000; ; left--, wait *= 2) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const body = Buffer.from(await res.arrayBuffer());
      if (left === 0 || !(res.status === 429 || res.status >= 500))
        return { ok: res.ok, status: res.status, body, range: res.headers.get("content-range") };
    } catch (e) {
      if (left === 0) throw e;
    }
    await sleep(wait);
  }
};

// The v4 protocol's calls for this job: the run and job are the ones the
// job's runtime token names in its scope (`Actions.Results:<run>:<job>`),
// unless a call's body names others.
const session = (env: Env) => {
  const token = need(env, "ACTIONS_RUNTIME_TOKEN");
  const base = `${need(env, "ACTIONS_RESULTS_URL").replace(/\/$/, "")}/twirp/github.actions.results.api.v1.ArtifactService/`;
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as {
    readonly scp?: string;
  };
  // Numbers on Forgejo, UUIDs on GitHub.
  const scope = /(?:^| )Actions\.Results:([\w-]+):([\w-]+)(?: |$)/.exec(claims.scp ?? "");
  if (scope === null) {
    // Which scopes it has and of how many parts, never their values.
    const has = (claims.scp ?? "")
      .split(" ")
      .map((s) => `${s.split(":")[0]}/${s.split(":").length}`);
    throw new Error(`the job's runtime token names no run and job: its scopes are ${has.join()}`);
  }
  const ids = { workflow_run_backend_id: scope[1], workflow_job_run_backend_id: scope[2] };
  const call = async (method: string, body: object) => {
    const res = await send(env, base + method, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...ids, ...body }),
    });
    if (!res.ok)
      throw new Error(`${method}: the server answered ${res.status} ${res.body.toString()}`);
    return JSON.parse(res.body.toString()) as Record<string, unknown>;
  };
  return call;
};

/** Uploads `bytes`, a zip, as the run's artifact `name`, kept `keepDays` days. */
export const upload = async (
  name: string,
  bytes: Buffer,
  keepDays: number,
  env: Env = process.env,
) => {
  const call = session(env);
  const created = await call("CreateArtifact", {
    name,
    version: 4,
    // An hour over: Forgejo keeps the whole days left until this time.
    expires_at: new Date(Date.now() + keepDays * 86_400_000 + 3_600_000).toISOString(),
  });
  const url = created.signedUploadUrl ?? created.signed_upload_url;
  if (typeof url !== "string") throw new Error("CreateArtifact gave no address to upload to");
  const put = async (query: string, body: string | Uint8Array<ArrayBuffer>, headers = {}) => {
    const res = await send(env, `${url}&${query}`, { method: "PUT", headers, body });
    if (!res.ok)
      throw new Error(`UploadArtifact: the server answered ${res.status} ${res.body.toString()}`);
  };
  const github = onGitHub(env);
  const blocks: Array<string> = [];
  for (let at = 0; at < bytes.length; at += CHUNK) {
    const chunk = new Uint8Array(bytes.subarray(at, at + CHUNK));
    if (!github) {
      await put("comp=appendBlock", chunk);
      continue;
    }
    // Azure wants a blob's block ids in base64, all of one length.
    const id = Buffer.from(String(blocks.length).padStart(6, "0")).toString("base64");
    await put(`comp=block&blockid=${encodeURIComponent(id)}`, chunk);
    blocks.push(id);
  }
  if (github)
    await put(
      "comp=blocklist",
      `<?xml version="1.0" encoding="utf-8"?><BlockList>${blocks.map((id) => `<Latest>${id}</Latest>`).join("")}</BlockList>`,
      { "x-ms-blob-content-type": "application/zip" },
    );
  await call("FinalizeArtifact", {
    name,
    size: String(bytes.length),
    hash: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  });
};

// The run and job that uploaded this run's artifact `name`, the latest of that
// name, as a job run again uploads it again.
const uploaderOf = async (call: ReturnType<typeof session>, name: string) => {
  const { artifacts = [] } = (await call("ListArtifacts", { name_filter: name })) as {
    readonly artifacts?: ReadonlyArray<{
      readonly workflow_run_backend_id: string;
      readonly workflow_job_run_backend_id: string;
      readonly database_id: string;
    }>;
  };
  const latest = artifacts.toSorted((a, b) => Number(b.database_id) - Number(a.database_id))[0];
  if (latest === undefined) throw new Error(`this run has no artifact ${name}`);
  const { workflow_run_backend_id, workflow_job_run_backend_id } = latest;
  return { workflow_run_backend_id, workflow_job_run_backend_id };
};

/**
 * The zip an earlier job of this run uploaded as its artifact `name`.  From
 * GitHub it comes piece by piece, each with a request's wait and tries of its
 * own: every tool's build is near 2 GB, which a slow machine can't fetch within
 * one request's wait.  A signed address lasts some minutes, so a piece refused
 * at one is asked for at a new one.
 */
export const download = async (name: string, env: Env = process.env) => {
  const call = session(env);
  const from = onGitHub(env) ? await uploaderOf(call, name) : {};
  const address = async () => {
    const signed = await call("GetSignedArtifactURL", { ...from, name });
    const url = signed.signedUrl ?? signed.signed_url;
    if (typeof url !== "string") throw new Error(`this run has no artifact ${name}`);
    return url;
  };
  const refused = (res: { readonly status: number; readonly body: Buffer }) =>
    new Error(`DownloadArtifact: the server answered ${res.status} ${res.body.toString()}`);
  let url = await address();
  if (!onGitHub(env)) {
    const res = await send(env, url);
    if (!res.ok) throw refused(res);
    return res.body;
  }
  let whole: Buffer | undefined;
  let at = 0;
  do {
    const piece = { headers: { Range: `bytes=${at}-${at + CHUNK - 1}` } };
    let res = await send(env, url, piece);
    if (res.status === 403) res = await send(env, (url = await address()), piece);
    if (!res.ok) throw refused(res);
    const [, start, size] = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.range ?? "") ?? [];
    if (res.status !== 206 || Number(start) !== at || res.body.length === 0)
      throw new Error(`DownloadArtifact: asked from byte ${at}, the server sent ${res.range}`);
    whole ??= Buffer.allocUnsafe(Number(size));
    res.body.copy(whole, at);
    at += res.body.length;
  } while (at < whole.length);
  return whole;
};

if (import.meta.main) {
  const [verb, name, file] = process.argv.slice(2);
  const run = async () => {
    if (verb === "upload" && name !== undefined && file !== undefined)
      return upload(name, zip([{ name: path.basename(file), data: fs.readFileSync(file) }]), 7);
    if (verb === "download" && name !== undefined && file !== undefined) {
      const [one, ...more] = unzip(await download(name));
      if (one === undefined || more.length > 0)
        throw new Error(`the artifact ${name} holds ${more.length + (one ? 1 : 0)} files, not one`);
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      return fs.writeFileSync(file, one.data);
    }
    console.error("usage: ci-artifact.ts upload|download <name> <file>");
    process.exit(2);
  };
  run().catch((e: unknown) => {
    console.error(`ci-artifact: ${(e as Error).message}`);
    process.exit(1);
  });
}
