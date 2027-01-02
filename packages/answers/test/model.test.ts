import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { answer, AnswerTrouble, look, type Model, type Question } from "../src/answers.ts";
import { Secret } from "@arroxy/os/keys";
import { addressOf } from "../src/model.ts";
import { ANSWER, serve, type Server, type Way } from "./server.ts";

const KEY = "sk-pretend-0123456789";
const question: Question = {
  instructions: "Answer from the text.",
  about: "[00:01] We bake bread.",
  chat: [{ by: "person", text: "What is it about?" }],
  model: "bread-1",
};
const from = (s: Server, service: Model["service"], more: Partial<Model> = {}): Model => ({
  kind: "model",
  service,
  address: `${s.url}/v1`,
  key: new Secret(KEY),
  ...more,
});
/** The answer's text, and the error that ended it, if one did. */
const read = async (source: Model, q: Partial<Question> = {}, each?: () => void) => {
  let text = "";
  try {
    for await (const piece of answer(source, { ...question, ...q })) {
      text += piece;
      each?.();
    }
    return { text, error: undefined };
  } catch (error) {
    return { text, error };
  }
};
const troubleOf = (e: unknown) => (e instanceof AnswerTrouble ? e.trouble : e);

describe("a model behind an address", () => {
  it.each(["openai", "anthropic", "openrouter", "other", "lmstudio"] as const)(
    "%s answers a chat about a text, with the key it needs",
    async (service) => {
      await using s = await serve();
      const chat = [
        { by: "person", text: "Which bread?" },
        { by: "model", text: "Rye." },
        { by: "person", text: "Sure?" },
      ] as const;
      expect(await read(from(s, service), { chat })).toEqual({
        text: ANSWER.join(""),
        error: undefined,
      });
      const [asked] = s.asked;
      for (const part of [question.instructions, question.about, "Which bread?", "Rye.", "Sure?"])
        expect(asked?.text).toContain(part);
      expect(asked?.headers[service === "anthropic" ? "x-api-key" : "authorization"]).toContain(
        KEY,
      );
    },
  );

  const openai = (status: number, code: string, message: string, headers = {}): Way => ({
    refuse: { status, body: { error: { message, type: code, code, param: null } }, headers },
  });
  const claude = (status: number, type: string, message: string): Way => ({
    refuse: { status, body: { type: "error", error: { type, message } } },
  });
  it.each([
    ["other", "signed_out", openai(401, "invalid_api_key", "Incorrect API key provided.")],
    ["other", "limit", openai(429, "rate_limit_exceeded", "Rate limit reached.")],
    ["other", "limit", openai(429, "insufficient_quota", "You exceeded your current quota.")],
    [
      "other",
      "too_long",
      openai(
        400,
        "context_length_exceeded",
        "This model's maximum context length is 128000 tokens.",
      ),
    ],
    ["other", "no_model", openai(404, "model_not_found", "The model does not exist.")],
    ["other", "failed", openai(500, "server_error", "Internal server error")],
    ["other", "unreachable", { breakAfter: 3 }],
    ["other", "failed", { cut: true }],
    ["ollama", "failed", { cut: true }],
    ["ollama", "unreachable", { breakAfter: 3 }],
    ["ollama", "failed", { garbled: true }],
    ["ollama", "signed_out", { refuse: { status: 401, body: "no JSON" } }],
    ["anthropic", "signed_out", claude(401, "authentication_error", "invalid x-api-key")],
    [
      "anthropic",
      "limit",
      claude(
        400,
        "invalid_request_error",
        "Your credit balance is too low to access the Anthropic API.",
      ),
    ],
    [
      "anthropic",
      "too_long",
      claude(400, "invalid_request_error", "prompt is too long: 250000 tokens > 200000 maximum"),
    ],
  ] satisfies ReadonlyArray<readonly [Model["service"], string, Way]>)(
    "%s ends as %s, asked once: %j",
    async (service, trouble, way) => {
      await using s = await serve(way);
      expect(troubleOf((await read(from(s, service))).error)).toBe(trouble);
      expect(s.asked).toHaveLength(1);
    },
  );

  it("says until when a limit holds", async () => {
    await using s = await serve(
      openai(429, "rate_limit_exceeded", "Later.", { "retry-after": "3600" }),
    );
    const { error } = await read(from(s, "other"));
    const minutes = ((error as AnswerTrouble).until!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThan(61);
  });

  it("ends as unreachable where nothing answers, and as unsent only where no connection was made, since any other may be paid for", async () => {
    for (const service of ["other", "ollama", "openai"] as const) {
      const gone = await serve();
      await gone[Symbol.asyncDispose]();
      const { error } = await read(from(gone, service));
      expect(error).toMatchObject({ trouble: "unreachable", unsent: true });
      await using broken = await serve({ breakAfter: 0 });
      const lost = (await read(from(broken, service))).error;
      expect(lost).toMatchObject({ trouble: "unreachable", unsent: false });
    }
  });

  it("never follows a redirect, which would carry the key elsewhere", async () => {
    await using elsewhere = await serve();
    await using s = await serve({
      refuse: {
        status: 307,
        body: {},
        headers: { location: `${elsewhere.url}/v1/chat/completions` },
      },
    });
    expect((await read(from(s, "other"))).error).toBeInstanceOf(AnswerTrouble);
    expect([...elsewhere.asked, ...elsewhere.others]).toEqual([]);
  });

  it.each([
    ["openrouter.ai/api/v1", "https://openrouter.ai/api/v1"],
    ["localhost:1234/v1/", "http://localhost:1234/v1"],
    ["192.168.1.7:8080", "http://192.168.1.7:8080"],
    ["10.example.com", "https://10.example.com"],
    ["httpbin.example.com", "https://httpbin.example.com"],
    ["https://me:pass@example.com", undefined],
    ["htps://api.example.com/v1", undefined],
    ["https//api.example.com/v1", undefined],
    ["https:/api.example.com/v1", undefined],
    ["https:\\\\api.example.com", undefined],
    ["http://https//api.example.com/v1", undefined],
    ["https/api.example.com/v1", undefined],
    ["ftp://api.example.com", undefined],
    ["", undefined],
  ])("reads the typed address %j as %j", (typed, address) => {
    expect(addressOf("other", typed)).toBe(address);
  });

  it("sends no key over plain http to a server that isn't nearby", async () => {
    let sent = 0;
    const source: Model = {
      kind: "model",
      service: "other",
      address: "http://example.com/v1",
      key: new Secret(KEY),
      send: { near: () => count(), far: () => count() },
    };
    const count = () => Promise.reject(new Error(`${++sent}`));
    expect((await read(source)).error).toBeInstanceOf(AnswerTrouble);
    expect(sent).toBe(0);
  });

  it.each([
    ["http://127.0.0.1:1234/v1", "near"],
    ["http://192.168.1.7/v1", "near"],
    ["http://[::1]:1234/v1", "near"],
    ["http://[::ffff:192.168.1.7]/v1", "near"],
    ["http://server.lan./v1", "near"],
    ["https://[::ffff:93.184.216.34]/v1", "far"],
    ["https://api.example.com/v1", "far"],
    ["https://[2001:db8::1]/v1", "far"],
  ])("goes to %s by the %s way, so a proxy sees no key sent nearby", async (address, way) => {
    const ways: Array<string> = [];
    const by = (name: string) => () => (ways.push(name), Promise.reject(new Error("no answer")));
    await read({
      kind: "model",
      service: "other",
      address,
      key: new Secret(KEY),
      send: { near: by("near"), far: by("far") },
    });
    expect(ways).toEqual([way]);
  });

  it("leaves the key out of an error, when the service quotes it too", async () => {
    await using s = await serve(
      openai(401, "invalid_api_key", `Incorrect API key provided: ${KEY}`),
    );
    const source = from(s, "other");
    const { error } = await read(source);
    const shown = [error, source].map(
      (x) => `${inspect(x, { depth: 9, showHidden: true })}${String(x)}${JSON.stringify(x)}`,
    );
    expect(shown.join()).toContain("Incorrect API key provided");
    expect(shown.join()).not.toContain(KEY);
  });

  // One that takes none refuses the whole question, so each list has some of both.
  it.each([
    [
      "openai",
      [{ id: "gpt-6.1-sol" }, { id: "gpt-5.4-mini" }, { id: "o3" }],
      [{ id: "gpt-4.1" }, { id: "gpt-5.4-pro" }, { id: "gpt-5-search-api" }, { id: "gpt-audio" }],
      { reasoning: { effort: "high" } },
    ],
    [
      "anthropic",
      [
        {
          id: "claude-opus-5-6",
          capabilities: {
            effort: {
              supported: true,
              low: { supported: true },
              medium: { supported: true },
              high: { supported: true },
            },
          },
        },
      ],
      [
        { id: "claude-haiku-4-5", capabilities: { effort: { low: { supported: false } } } },
        { id: "claude-old", capabilities: null },
      ],
      { output_config: { effort: "high" } },
    ],
    ["openrouter", [], [{ id: "openai/gpt-6.1-sol" }], undefined],
  ] as const)(
    "%s offers an effort for its models that take one, and asks with it",
    async (service, some, none, sent) => {
      await using s = await serve({ models: [...some, ...none] });
      const { models } = await look(from(s, service));
      expect(models.filter((m) => m.effort).map((m) => m.id)).toEqual(some.map((m) => m.id));
      expect(models).toHaveLength(some.length + none.length);
      if (sent === undefined) return;
      expect((await read(from(s, service), { effort: "high" })).text).toBe(ANSWER.join(""));
      expect(JSON.parse(s.asked[0]!.text)).toMatchObject(sent);
    },
  );

  it.each(["other", "ollama"] as const)(
    "%s lets no word through after a stop, and closes the request",
    async (service) => {
      await using s = await serve({ endless: true });
      const stop = new AbortController();
      let pieces = 0;
      const { error } = await read(from(s, service), { signal: stop.signal }, () => {
        if (++pieces === 3) stop.abort(new Error("stopped"));
      });
      expect((error as Error).message).toBe("stopped");
      expect(pieces).toBe(3);
      await s.left;
    },
  );
});

describe("a model on this computer", () => {
  it("LM Studio is never asked for a model it lacks, since it would answer with another", async () => {
    await using s = await serve();
    expect(troubleOf((await read(from(s, "lmstudio"), { model: "rye-9" })).error)).toBe("no_model");
    expect(s.asked).toEqual([]);
  });

  it("Ollama gets the memory a long text needs, or no text at all", async () => {
    await using s = await serve({ reads: 131_072 });
    const about = "The speaker goes on about gardens, soil and rain. ".repeat(1000);
    expect((await read(from(s, "ollama"), { about })).text).toBe(ANSWER.join(""));
    const { options, truncate } = JSON.parse(s.asked[0]!.text);
    expect(options.num_ctx).toBeGreaterThan(about.length / 4);
    expect(truncate).toBe(false);
    s.way = { reads: 8192 };
    expect(troubleOf((await read(from(s, "ollama"), { about })).error)).toBe("too_long");
    expect(s.asked).toHaveLength(1);
  });
});
