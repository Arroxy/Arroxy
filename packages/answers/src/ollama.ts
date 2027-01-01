// An answer from Ollama on the person's own computer, at Ollama's own address.
// Not at the one it shares with OpenAI's kind, which OpenCode's library
// speaks: there Ollama gives a model its usual memory, 4,096 tokens on most
// computers, whatever it was told before, and drops the start of a longer text
// in silence.  Here each question says how much memory it needs, and Ollama
// is told to refuse rather than cut.
//
// Some models it offers run in its maker's cloud, and it passes the words on;
// it says so of each, and so does the look.
//
// Ollama's own library asks and reads, over a `fetch` of ours that holds what
// it doesn't: a stop, which it takes only once the answer has begun; a refusal
// as a trouble, where it would write to the console; and a line that isn't
// whole, which it would pass over, so that words were missing from an answer
// that looks whole.  Of what it would send, only the address and the body go,
// so no key it finds in the environment does.

import { ReadableStream as NodeStream } from "node:stream/web";
import { type ChatRequest, Ollama } from "ollama/browser";
import { AnswerTrouble, type ModelInfo, type Question } from "./answers.ts";

/**
 * How many tokens `text` is, on the high side.  Measured on two models, a
 * token holds 3.8 characters of English, 1.7 to 2.9 of other alphabets, and
 * 1.1 to 1.9 of Hindi, Chinese or Japanese.
 */
const tokensAtMost = (text: string): number => {
  let n = 0;
  for (const c of text) {
    const at = c.codePointAt(0) ?? 0;
    n += at < 0x80 ? 1 / 3 : at < 0x900 ? 1 / 1.6 : 1;
  }
  return Math.ceil(n);
};

/** Room kept for the answer, in tokens. */
const ANSWER = 4096;

/** Ollama at an address: `send` posts a body to a URL, and gives a good answer or throws an `AnswerTrouble`. */
export interface Server {
  readonly address: string;
  readonly send: (url: string, body: string, signal: AbortSignal) => Promise<Response>;
}

const lost = () => new AnswerTrouble("unreachable", "Ollama stopped before its answer was whole.");

/** The answer's lines as they come, each a whole JSON value; else it breaks off with why. */
const whole = async function* (body: ReadableStream<Uint8Array>): AsyncIterable<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const checked = (line: string) => {
    try {
      JSON.parse(line);
    } catch {
      throw new AnswerTrouble("failed", "Ollama's answer can't be read.");
    }
    return encoder.encode(`${line}\n`);
  };
  const reader = body.getReader();
  let rest = "";
  for (;;) {
    const next = await reader.read().catch(() => {
      throw lost();
    });
    if (next.done) break;
    const lines = (rest + decoder.decode(next.value, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const l of lines) if (l.trim() !== "") yield checked(l);
  }
  if (rest.trim() !== "") yield checked(rest);
};

/** Its library, for what is asked until `signal`. */
const clientOf = (at: Server, signal: AbortSignal) =>
  new Ollama({
    host: at.address,
    fetch: async (to, init) => {
      const url = to instanceof Request ? to.url : String(to);
      const got = await at.send(url, init?.body as string, signal);
      const lines = got.body === null ? null : NodeStream.from(whole(got.body));
      return new Response(lines as ConstructorParameters<typeof Response>[0]);
    },
  });

/** What Ollama tells of a model: the most tokens it reads, whether it writes answers, and whether it only passes them on from elsewhere. */
const show = async (client: Ollama, model: string) => {
  // By the library's type both are always there; an older Ollama leaves out the second.
  const shown = (await client.show({ model })) as unknown as {
    readonly model_info?: Readonly<Record<string, unknown>>;
    readonly capabilities?: ReadonlyArray<string>;
    readonly remote_host?: string; // none for a model that runs in this Ollama
  };
  const most = Object.entries(shown.model_info ?? {}).find(([k]) =>
    k.endsWith(".context_length"),
  )?.[1];
  return {
    reads: typeof most === "number" ? most : undefined,
    answers: shown.capabilities?.includes("completion") ?? true,
    elsewhere: Boolean(shown.remote_host),
  };
};

/** `models` with how much each reads and which run elsewhere, those that write no answers left out. */
export const ollamaReads = async (
  at: Server,
  models: ReadonlyArray<ModelInfo>,
  signal: AbortSignal,
): Promise<ReadonlyArray<ModelInfo>> => {
  const client = clientOf(at, signal);
  const all: Array<ModelInfo> = [];
  for (const m of models) {
    const { reads, answers, elsewhere } = await show(client, m.id);
    if (answers)
      all.push({
        ...m,
        ...(reads === undefined ? {} : { reads }),
        ...(elsewhere ? { elsewhere } : {}),
      });
  }
  return all;
};

export const ollamaAnswer = async function* (
  at: Server,
  model: string,
  q: Question,
  messages: ReadonlyArray<{ readonly role: string; readonly content: string }>,
): AsyncIterable<string> {
  const all = [{ role: "system", content: q.instructions }, ...messages];
  const needs = tokensAtMost(all.map((m) => m.content).join("\n")) + ANSWER;
  // The library leaves open an answer nobody reads to its end.
  const left = new AbortController();
  const client = clientOf(
    at,
    q.signal === undefined ? left.signal : AbortSignal.any([q.signal, left.signal]),
  );
  try {
    const { reads: most } = await show(client, model);
    if (most !== undefined && most < needs)
      throw new AnswerTrouble(
        "too_long",
        `${model} reads ${most} tokens, and this needs about ${needs}.`,
      );
    // Its type lacks the two that forbid cutting; it sends them as they are.
    const request: ChatRequest & { readonly truncate: false; readonly shift: false } = {
      model,
      messages: all,
      truncate: false,
      shift: false,
      options: {
        // In steps, so that the next question of a chat finds the model loaded as it needs it.
        num_ctx: Math.min(Math.ceil(needs / 8192) * 8192, most ?? Number.POSITIVE_INFINITY),
      },
    };
    for await (const said of await client.chat({ ...request, stream: true })) {
      if (said.message?.content) yield said.message.content;
      if (!said.done) continue;
      const why = said.done_reason as string | undefined;
      if (why === undefined || why === "stop") return;
      throw new AnswerTrouble("failed", `The model stopped before its answer was whole: ${why}.`);
    }
  } catch (e) {
    // The library's own words for an answer that ended with no last line.
    throw e instanceof Error && e.message.startsWith("Did not receive done") ? lost() : e;
  } finally {
    left.abort();
  }
};
