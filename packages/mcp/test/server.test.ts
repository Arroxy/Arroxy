// What the server reads of a call's host before a tool runs: whether it shows
// forms, as a 2026 host says in each request and a 2025 host once; progress
// when the call asked for it; and a retried call's state, refused unless
// this adapter signed it.  The contexts are hand-written, modeled on the
// SDK's `ServerContext` (2.4.0).

import { describe, expect, it } from "vitest";
import { CLIENT_CAPABILITIES_META_KEY } from "@modelcontextprotocol/server";
import { hostOf } from "../src/server.ts";

const server = (caps?: object) => ({ server: { getClientCapabilities: () => caps } }) as never;
const ctx = (o: { envelope?: object; meta?: object; state?: string; responses?: object } = {}) => {
  const notified: Array<unknown> = [];
  return {
    notified,
    ctx: {
      mcpReq: {
        signal: new AbortController().signal,
        ...(o.envelope === undefined ? {} : { envelope: o.envelope }),
        ...(o.meta === undefined ? {} : { _meta: o.meta }),
        requestState: () => o.state,
        ...(o.responses === undefined ? {} : { inputResponses: o.responses }),
        notify: async (n: unknown) => void notified.push(n),
      },
    } as never,
  };
};

describe("a call's host", () => {
  it("shows forms when it declared form elicitation, or bare elicitation, in its request or its session", async () => {
    const forms = async (s: object | undefined, envelope?: object) =>
      ((await hostOf(server(s), ctx(envelope === undefined ? {} : { envelope }).ctx)) as any).forms;
    expect(
      await forms(undefined, { [CLIENT_CAPABILITIES_META_KEY]: { elicitation: { form: {} } } }),
    ).toBe(true);
    expect(await forms({ elicitation: {} })).toBe(true);
    expect(await forms({ elicitation: { url: {} } })).toBe(false);
    expect(await forms({})).toBe(false);
  });

  it("gets the counts as progress when its call carried a progress token", async () => {
    const { ctx: c, notified } = ctx({ meta: { progressToken: "p1" } });
    const host = (await hostOf(server(), c)) as any;
    host.progress(5_000, 50_000, "2 active");
    await Promise.resolve();
    expect(notified).toEqual([
      {
        method: "notifications/progress",
        params: { progressToken: "p1", progress: 5_000, total: 50_000, message: "2 active" },
      },
    ]);
    expect(((await hostOf(server(), ctx().ctx)) as any).progress).toBeUndefined();
  });

  it("refuses a retried call whose state this adapter didn't sign, before any tool runs", async () => {
    const forged = ctx({
      state: "v1.eyJwIjp7fX0.AAAA",
      responses: { answer: { action: "accept", content: {} } },
    });
    expect(await hostOf(server({ elicitation: {} }), forged.ctx)).toContain("call wait again");
  });
});
