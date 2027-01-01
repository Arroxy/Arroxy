// An answer from a model behind an address: a company's by the person's own
// key, or one on their own computer.  The one file that calls OpenCode's
// library (`@opencode/ai`), and the one that opens a key.
//
// A key goes to its service's own address alone: a redirect is refused, since
// it could carry the key elsewhere, and no proxy is asked for a server nearby,
// which may speak plain http.  A key a service says back is taken out of its
// errors, and a model named by it is left out; an answer's own words are given
// as they come.
//
// Ollama is asked at its own address instead (ollama.ts).  LM Studio, asked for
// a model it doesn't have, answers with the one it has loaded, so its list is
// looked at first.

import { AI, AIError } from "@opencode/ai";
import { anthropic } from "@opencode/ai/providers/anthropic";
import { openai } from "@opencode/ai/providers/openai";
import { openaiCompatible } from "@opencode/ai/providers/openai-compatible";
import {
  AnswerTrouble,
  efforts,
  type Model,
  type Look,
  type ModelInfo,
  type Question,
  type Service,
  type Trouble,
} from "./answers.ts";
import { ollamaAnswer, ollamaReads, type Server } from "./ollama.ts";

const usual: Readonly<Record<Exclude<Service, "other">, string>> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://127.0.0.1:11434/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
};

/** Whether `host` is this computer or one beside it, where servers seldom have a certificate. */
const nearby = (host: string): boolean =>
  !/[.:]/.test(host) ||
  /\.(local|lan|home|internal|localhost|home\.arpa)$/i.test(host) ||
  (/^(127|10)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(
    host,
  ) &&
    /^[\d.]+$/.test(host)) ||
  /^\[(::1\]|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i.test(host);

/**
 * The address a service answers at: `typed` as Arroxy keeps it, or its usual
 * one.  Typed with no `http`, it is `https`, but for a server nearby.
 * Undefined for `other` with none, for what is no web address, a mistyped
 * `http` included, which would leave its rest as the name of a server nearby,
 * and for one with a sign-in or a query, which would show wherever it does.
 */
export const addressOf = (service: Service, typed?: string): string | undefined => {
  const text = typed?.trim() || (service === "other" ? "" : usual[service]);
  const whole = /^https?:\/\//i.test(text);
  if (!whole && /^[^/\\]*(:[/\\]|[/\\]{2})/.test(text)) return undefined;
  const plain = URL.parse(whole ? text : `http://${text}`);
  const url =
    plain !== null && !whole && !nearby(plain.hostname) ? URL.parse(`https://${text}`) : plain;
  return text === "" ||
    url === null ||
    url.pathname.startsWith("//") ||
    /^https?$/.test(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
    ? undefined
    : url.href.replace(/\/+$/, "");
};

/** Whether an address (`addressOf`) is this computer's own, which no other answers at. */
export const isHere = (address: string): boolean => {
  const host = new URL(address).hostname;
  return /^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(host);
};

/** Whether a key may go to an address (`addressOf`): over plain http only to a server nearby. */
export const takesKey = (address: string): boolean =>
  !address.startsWith("http:") || nearby(new URL(address).hostname);

/** Whether a request failed before it had a connection: its name wasn't found, or nobody took it. */
const neverLeft = (e: unknown): boolean => {
  const why = (e as { readonly cause?: NodeJS.ErrnoException & Partial<AggregateError> }).cause;
  // With more than one address, the failure of each.
  const all = [why, ...(why?.errors ?? [])] as ReadonlyArray<NodeJS.ErrnoException | undefined>;
  return (
    why?.code === "UND_ERR_CONNECT_TIMEOUT" ||
    all.some((x) => x?.syscall === "connect" || x?.syscall === "getaddrinfo")
  );
};

/** A source ready to ask: its address, its key, and the only way its requests go out. */
const reach = (from: Model) => {
  const typed = addressOf(from.service, from.address);
  // Ollama's own calls and the ones it shares lie side by side.
  const address = from.service === "ollama" ? typed?.replace(/(\/v1)?$/, "/v1") : typed;
  if (address === undefined) throw new AnswerTrouble("unreachable", "That isn't an address.");
  const key = from.key?.open();
  if (key !== undefined && !takesKey(address))
    throw new AnswerTrouble("failed", "A key is sent only over https.");
  const send =
    (nearby(new URL(address).hostname) ? from.send?.near : from.send?.far) ?? globalThis.fetch;
  let unsent = false;
  return {
    address,
    key,
    local: from.service === "ollama" || from.service === "lmstudio" || from.service === "other",
    fetch: (async (to, init) => {
      unsent = false;
      try {
        return await send(to, { ...init, redirect: "error" });
      } catch (e) {
        unsent = neverLeft(e);
        throw e;
      }
    }) as typeof globalThis.fetch,
    /** Whether its last request never left, as `AnswerTrouble.unsent`. */
    unsent: () => unsent,
    /** `words` without the key, for a service that quotes it back. */
    clean: (words: string) => (key === undefined ? words : words.replaceAll(key, "<key>")),
  };
};
type Reach = ReturnType<typeof reach>;

const byStatus = (status: number): Trouble =>
  status === 401
    ? "signed_out"
    : status === 402 || status === 429
      ? "limit"
      : status === 404
        ? "no_model"
        : "failed";

/** Ollama at its own address, which its `/v1` stands under. */
const ollamaAt = (r: Reach): Server => ({
  address: r.address.replace(/\/v1$/, ""),
  send: (url, body, signal) =>
    ask(
      r,
      url,
      {
        "content-type": "application/json",
        ...(r.key === undefined ? {} : { authorization: `Bearer ${r.key}` }),
      },
      body,
      signal,
    ),
});

/** One request beside the library's: an answer that is good, or an `AnswerTrouble`. */
const ask = async (
  r: Reach,
  url: string,
  headers: Readonly<Record<string, string>>,
  body?: string,
  signal?: AbortSignal,
): Promise<Response> => {
  let got: Response;
  try {
    got = await r.fetch(url, {
      headers,
      ...(body === undefined ? {} : { method: "POST", body }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    signal?.throwIfAborted();
    throw new AnswerTrouble("unreachable", `Nothing answers at ${r.address}.`);
  }
  if (got.ok) return got;
  const text = r.clean(await got.text().catch(() => ""));
  // Ollama says so with a plain 400.
  const tooLong = got.status === 400 && /context (length|size|window)|too long/i.test(text);
  throw new AnswerTrouble(
    tooLong ? "too_long" : byStatus(got.status),
    text || `HTTP ${got.status}`,
  );
};

interface Listed {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly display_name?: unknown;
  readonly max_input_tokens?: unknown;
  readonly context_length?: unknown;
  readonly capabilities?: {
    readonly effort?: Readonly<Record<string, { readonly supported?: unknown } | null>> | null;
  } | null;
}
// Anthropic says it in its list.  OpenAI's says nothing, so its name tells: all
// that think, but `pro`, which knows no low.
const takesEffort = (service: Service, m: Listed): boolean =>
  service === "anthropic"
    ? efforts.every((e) => m.capabilities?.effort?.[e]?.supported === true)
    : service === "openai" &&
      /^(gpt-([5-9]|\d\d)|o\d)/.test(String(m.id)) &&
      !/-(pro|chat|search|audio|image|realtime|transcribe|tts)\b/.test(String(m.id));

const list = async (
  from: Model,
  r: Reach,
  signal?: AbortSignal,
): Promise<ReadonlyArray<ModelInfo>> => {
  const answered = await ask(
    r,
    `${r.address}/models${from.service === "anthropic" ? "?limit=1000" : ""}`,
    r.key === undefined
      ? {}
      : from.service === "anthropic"
        ? { "x-api-key": r.key, "anthropic-version": "2023-06-01" }
        : { authorization: `Bearer ${r.key}` },
    undefined,
    signal,
  );
  const got = (await answered.json().catch(() => {
    signal?.throwIfAborted();
  })) as { readonly data?: unknown } | null | undefined;
  // Ollama with no model yet says null.
  const data = got?.data === null ? [] : got?.data;
  if (!Array.isArray(data))
    throw new AnswerTrouble("failed", `${r.address} didn't answer as an AI service does.`);
  return (data as ReadonlyArray<Listed | null>).flatMap((m) => {
    if (typeof m?.id !== "string") return [];
    const name = m.display_name ?? m.name;
    if (r.clean(`${m.id} ${String(name)}`) !== `${m.id} ${String(name)}`) return [];
    const reads = m.max_input_tokens ?? m.context_length;
    return [
      {
        id: m.id,
        name: typeof name === "string" ? name : m.id,
        ...(typeof reads === "number" ? { reads } : {}),
        ...(takesEffort(from.service, m) ? { effort: true as const } : {}),
      },
    ];
  });
};

export const modelLook = async (from: Model, signal?: AbortSignal): Promise<Look> => {
  const r = reach(from);
  // OpenRouter lists its models to anyone, and only this says whether it takes the key.
  if (from.service === "openrouter")
    await ask(r, `${r.address}/key`, { authorization: `Bearer ${r.key ?? ""}` }, undefined, signal);
  const models = await list(from, r, signal);
  return {
    models:
      from.service === "ollama"
        ? await ollamaReads(ollamaAt(r), models, signal ?? new AbortController().signal)
        : models,
    costs: r.key !== undefined,
  };
};

const troubleOf = (e: unknown, r: Reach): AnswerTrouble => {
  if (e instanceof AnswerTrouble)
    return new AnswerTrouble(e.trouble, r.clean(e.message), e.until, r.unsent());
  if (!(e instanceof AIError))
    return new AnswerTrouble("failed", r.clean(e instanceof Error ? e.message : String(e)));
  const why = e.reason;
  const trouble: Trouble =
    why._tag === "Authentication" && e.status !== 403 // which is as often a country or a rule
      ? "signed_out"
      : why._tag === "RateLimit" || why._tag === "QuotaExceeded"
        ? "limit"
        : why._tag === "ContextOverflow" || why._tag === "PayloadTooLarge"
          ? "too_long"
          : why._tag === "Network" || why._tag === "Timeout"
            ? "unreachable"
            : why._tag === "InvalidRequest" && /credit balance/i.test(e.message)
              ? "limit" // Anthropic's word for no money left
              : why._tag === "InvalidRequest" && e.status === 404
                ? "no_model"
                : "failed";
  const wait = "retryAfterMs" in why ? why.retryAfterMs : undefined;
  return new AnswerTrouble(
    trouble,
    r.clean(e.message),
    trouble === "limit" && wait !== undefined ? new Date(Date.now() + wait) : undefined,
    r.unsent(),
  );
};

export const modelAnswer = async function* (from: Model, q: Question): AsyncIterable<string> {
  q.signal?.throwIfAborted();
  const r = reach(from);
  const { model, effort } = q;
  if (model === undefined) throw new AnswerTrouble("no_model", "No model is picked.");
  try {
    if (from.service === "lmstudio" && !(await list(from, r, q.signal)).some((m) => m.id === model))
      throw new AnswerTrouble("no_model", `LM Studio has no model ${model}.`);
    const messages = [
      { role: "user" as const, content: `<text>\n${q.about}\n</text>` },
      ...q.chat.map((t) =>
        t.by === "person"
          ? { role: "user" as const, content: t.text }
          : { role: "assistant" as const, content: t.text },
      ),
    ];
    if (from.service === "ollama") {
      for await (const text of ollamaAnswer(ollamaAt(r), model, q, messages)) {
        q.signal?.throwIfAborted();
        yield text;
      }
      return;
    }
    const set = { baseURL: r.address, apiKey: r.key ?? "none" };
    const asked =
      from.service === "openai"
        ? openai(set).model(model)
        : from.service === "anthropic"
          ? anthropic(set).model(model)
          : openaiCompatible(set).model(model);
    const events = AI.make({ fetch: r.fetch }).stream(
      {
        model: asked,
        system: q.instructions,
        messages,
        ...(effort === undefined
          ? {}
          : { native: from.service === "anthropic" ? { effort } : { reasoningEffort: effort } }),
        ...(r.local ? { http: { timeout: { headers: false as const } } } : {}),
      },
      // 2.6.7 never asks again by itself.  From 2.7 it does, unless told not to with `retry: false`.
      q.signal === undefined ? {} : { signal: q.signal },
    );
    for await (const e of events) {
      q.signal?.throwIfAborted();
      if (e.type === "text-delta") yield e.text;
      if (e.type === "finish" && e.reason !== "stop")
        throw new AnswerTrouble(
          "failed",
          `The model stopped before its answer was whole: ${e.reason}.`,
        );
    }
  } catch (e) {
    q.signal?.throwIfAborted();
    throw troubleOf(e, r);
  }
};
