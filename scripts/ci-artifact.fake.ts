// A fake Forgejo's artifact service for one run, which ci-artifact.ts and
// ci-evidence.ts's tests share.  Hand-written, modeled on Forgejo 15's v4
// artifact handlers (routers/api/actions/artifactsv4.go): it takes only
// the job's own run, appends each upload in order, refuses a finalize whose
// SHA-256 doesn't match what it received, and serves a finalized artifact
// from a signed address.  With `github` it answers as GitHub's does instead,
// modeled on what GitHub's own client sends and reads (actions/toolkit 01538f29,
// `packages/artifact` 6.3.1): in snake_case, taking an upload only as an Azure
// blob's blocks, giving an artifact's address only to a call that names the job
// that uploaded it, which its list says, oldest first, and answering the first
// create and block 503 and breaking the first download off, as a passing outage
// does.

import { createHash } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach } from "vitest";

const servers: Array<http.Server> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

// The run's artifacts, by name, as the server finalized them, and how many
// it was asked to create.
export const forgejo = async (run: string, { github = false } = {}) => {
  const artifacts = new Map<string, Buffer>();
  const state = { url: "", artifacts, created: 0 };
  const pending = new Map<string, Array<Buffer>>();
  const blocks = new Map<string, Buffer>();
  // Every artifact uploaded, by its job, as a job run again uploads one again.
  const uploads: Array<{ name: string; job: string; bytes?: Buffer }> = [];
  const out = new Set(
    github ? ["CreateArtifact null", "UploadArtifact block", "DownloadArtifact null"] : [],
  );
  const server = http.createServer((req, res) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "", "http://x");
      const method = url.pathname.split("/").at(-1);
      const fail = (status: number) => res.writeHead(status).end();
      if (out.delete(`${method} ${url.searchParams.get("comp")}`)) {
        if (method !== "DownloadArtifact") return fail(503);
        res.writeHead(200, { "content-length": "1000" }).write("PK");
        return setImmediate(() => res.destroy());
      }
      if (method === "UploadArtifact") {
        const parts = pending.get(url.searchParams.get("artifactName") ?? "");
        // As Azure's Put Block and Put Block List take a blob, for a GitHub run.
        const comp = url.searchParams.get("comp");
        if (parts !== undefined && github && comp === "block") {
          blocks.set(url.searchParams.get("blockid") ?? "", Buffer.concat(chunks));
          return res.writeHead(201).end();
        }
        if (parts !== undefined && github && comp === "blocklist") {
          const ids = [
            ...Buffer.concat(chunks)
              .toString()
              .matchAll(/<Latest>([^<]+)<\/Latest>/g),
          ];
          const listed = ids.map(([, id]) => blocks.get(id ?? ""));
          if (listed.some((b) => b === undefined)) return fail(400);
          parts.push(...(listed as Array<Buffer>));
          return res.writeHead(201).end();
        }
        if (parts === undefined || github || comp !== "appendBlock") return fail(404);
        parts.push(Buffer.concat(chunks));
        return res.writeHead(201).end('"appended"');
      }
      if (method === "DownloadArtifact") {
        const bytes = artifacts.get(url.searchParams.get("artifactName") ?? "");
        if (bytes === undefined || url.searchParams.get("sig") !== "s") return fail(404);
        return res.end(bytes);
      }
      const scopes = Buffer.from(req.headers.authorization?.split(".")[1] ?? "", "base64url");
      if (!scopes.toString().includes(`Actions.Results:${run}:`)) return fail(401);
      const body = JSON.parse(Buffer.concat(chunks).toString()) as {
        readonly workflow_run_backend_id: string;
        readonly workflow_job_run_backend_id: string;
        readonly name: string;
        readonly name_filter?: string;
        readonly hash?: string;
        readonly size?: string;
      };
      if (body.workflow_run_backend_id !== run) return fail(400);
      if (method === "CreateArtifact") {
        state.created++;
        pending.set(body.name, []);
        uploads.push({ name: body.name, job: body.workflow_job_run_backend_id });
        const address = server.address() as AddressInfo;
        return res.end(
          JSON.stringify({
            ok: true,
            [github ? "signed_upload_url" : "signedUploadUrl"]:
              `http://127.0.0.1:${address.port}/twirp/x/UploadArtifact?sig=s&artifactName=${encodeURIComponent(body.name)}`,
          }),
        );
      }
      if (method === "FinalizeArtifact") {
        const bytes = Buffer.concat(pending.get(body.name) ?? []);
        const sha = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
        if (body.hash !== sha || body.size !== String(bytes.length)) return fail(500);
        artifacts.set(body.name, bytes);
        uploads.at(-1)!.bytes = bytes;
        return res.end(JSON.stringify({ ok: true, artifactId: "1" }));
      }
      if (github && method === "ListArtifacts")
        return res.end(
          JSON.stringify({
            artifacts: uploads.flatMap(({ name, job }, i) =>
              name !== body.name_filter
                ? []
                : [
                    {
                      workflow_run_backend_id: run,
                      workflow_job_run_backend_id: job,
                      database_id: String(i + 9),
                      name,
                    },
                  ],
            ),
          }),
        );
      if (method === "GetSignedArtifactURL") {
        if (!artifacts.has(body.name)) return fail(404);
        const of = uploads.find(
          (u) => u.name === body.name && u.job === body.workflow_job_run_backend_id,
        );
        if (github && of?.bytes === undefined) return fail(404);
        if (github) artifacts.set(body.name, of!.bytes!);
        const address = server.address() as AddressInfo;
        return res.end(
          JSON.stringify({
            [github ? "signed_url" : "signedUrl"]:
              `http://127.0.0.1:${address.port}/twirp/x/DownloadArtifact?sig=s&artifactName=${encodeURIComponent(body.name)}`,
          }),
        );
      }
      fail(404);
    });
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return state;
};

// A runtime token whose scope names run `run` and job `job`, as Forgejo signs one.
export const token = (run: string, job = "49") =>
  ["{}", JSON.stringify({ scp: `Actions.Results:${run}:${job}` }), "sig"]
    .map((p) => Buffer.from(p).toString("base64url"))
    .join(".");
