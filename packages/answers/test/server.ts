// A pretend model server on this computer, for the tests of who is asked and
// what: it speaks OpenAI's two addresses, Anthropic's and Ollama's own.  What
// it says is written by hand after each company's documents, none captured.

import * as http from "node:http";
import type { AddressInfo } from "node:net";

export const ANSWER = ["The ", "video ", "shows ", "how ", "bread ", "is ", "baked."];

export interface Asked {
  readonly path: string;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
}

export interface Way {
  /** Answers a question for a model with this instead. */
  readonly refuse?: {
    readonly status: number;
    readonly body: unknown;
    readonly headers?: Record<string, string>;
  };
  /** Orders the program to run this tool, whether it was offered or not, at the first question. */
  readonly tool?: { readonly name: string; readonly input: Record<string, unknown> };
  /** Ends the connection after this many words. */
  readonly breakAfter?: number;
  /** Says at the end that the answer met its limit. */
  readonly cut?: boolean;
  /** Never ends an answer. */
  readonly endless?: boolean;
  /** Breaks a line of Ollama's answer in the middle. */
  readonly garbled?: boolean;
  /** Its list of models, as its service writes one. */
  readonly models?: ReadonlyArray<unknown>;
  /** The most tokens its model reads, for Ollama's own calls. */
  readonly reads?: number;
}

export interface Server extends AsyncDisposable {
  readonly url: string;
  /** Each question for a model, in order; `others`: all else that was asked. */
  readonly asked: ReadonlyArray<Asked>;
  readonly others: ReadonlyArray<Asked>;
  /** Resolves once a client leaves an answer that isn't whole. */
  readonly left: Promise<void>;
  way: Way;
}

export const serve = async (way: Way = {}): Promise<Server> => {
  const asked: Array<Asked> = [];
  const others: Array<Asked> = [];
  let leave = () => {};
  const left = new Promise<void>((r) => (leave = r));
  const self = { way };
  const server = http.createServer(async (q, r) => {
    let text = "";
    for await (const c of q) text += String(c);
    const path = (q.url ?? "").replace(/\?.*$/, "");
    const kind = /\/(chat\/completions|responses|messages|api\/chat)$/.exec(path)?.[1];
    const now = { path, headers: q.headers, text };
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      r.writeHead(status, { "content-type": "application/json", ...headers });
      r.end(JSON.stringify(body));
    };
    const w = self.way;
    if (q.method !== "POST" || kind === undefined) {
      others.push(now);
      if (path.endsWith("/models"))
        return json(200, { data: self.way.models ?? [{ id: "bread-1" }], models: [] });
      if (path === "/api/show")
        return json(200, { model_info: { "llama.context_length": w.reads } });
      return json(200, {});
    }
    asked.push(now);
    if (w.refuse !== undefined) return json(w.refuse.status, w.refuse.body, w.refuse.headers);
    r.writeHead(200, { "content-type": "text/event-stream" });
    r.on("close", () => (r.writableFinished ? undefined : leave()));
    const event = (type: string, o: object) =>
      r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
    const chunk = (delta: object, finish_reason: string | null) =>
      r.write(
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "bread-1", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      );
    const tool = asked.length === 1 ? w.tool : undefined;
    const words = async (say: (word: string) => void) => {
      for (let i = 0; w.endless === true || i < ANSWER.length; i++) {
        if (i === w.breakAfter) return r.destroy();
        if (r.destroyed) return;
        say(ANSWER[i % ANSWER.length] ?? "");
        await new Promise((ok) => setTimeout(ok, 10));
      }
    };
    if (kind === "api/chat") {
      const line = (o: object) => r.write(`${JSON.stringify({ model: "bread-1", ...o })}\n`);
      await words((content) => line({ message: { role: "assistant", content }, done: false }));
      if (w.garbled === true) r.write('{"message":{"content":"lo\n');
      if (!r.destroyed)
        line({
          message: { role: "assistant", content: "" },
          done: true,
          done_reason: w.cut === true ? "length" : "stop",
        });
    } else if (kind === "messages") {
      const usage = { input_tokens: 9, output_tokens: 9 };
      event("message_start", {
        message: {
          id: "m",
          type: "message",
          role: "assistant",
          model: "bread-1",
          content: [],
          stop_reason: null,
          usage,
        },
      });
      event("content_block_start", {
        index: 0,
        content_block:
          tool === undefined
            ? { type: "text", text: "" }
            : { type: "tool_use", id: "t1", name: tool.name, input: {} },
      });
      if (tool === undefined)
        await words((text) =>
          event("content_block_delta", { index: 0, delta: { type: "text_delta", text } }),
        );
      else
        event("content_block_delta", {
          index: 0,
          delta: { type: "input_json_delta", partial_json: JSON.stringify(tool.input) },
        });
      event("content_block_stop", { index: 0 });
      event("message_delta", {
        delta: {
          stop_reason: tool !== undefined ? "tool_use" : w.cut === true ? "max_tokens" : "end_turn",
        },
        usage,
      });
      event("message_stop", {});
    } else if (kind === "responses") {
      const item = { type: "message", id: "m1", role: "assistant" };
      event("response.created", { response: { id: "r1" } });
      if (tool === undefined) {
        event("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
        await words((delta) =>
          event("response.output_text.delta", {
            item_id: "m1",
            output_index: 0,
            content_index: 0,
            delta,
          }),
        );
        event("response.output_item.done", {
          output_index: 0,
          item: { ...item, content: [{ type: "output_text", text: ANSWER.join("") }] },
        });
      } else
        event("response.output_item.done", {
          output_index: 0,
          item: {
            type: "function_call",
            id: "f1",
            call_id: "c1",
            name: tool.name,
            arguments: JSON.stringify(tool.input),
          },
        });
      event(w.cut === true ? "response.incomplete" : "response.completed", {
        response: {
          id: "r1",
          ...(w.cut === true ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
          usage: { input_tokens: 9, output_tokens: 9, total_tokens: 18 },
        },
      });
    } else {
      if (tool === undefined) await words((content) => chunk({ role: "assistant", content }, null));
      else
        chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "c1",
                type: "function",
                function: { name: tool.name, arguments: JSON.stringify(tool.input) },
              },
            ],
          },
          null,
        );
      chunk({}, tool !== undefined ? "tool_calls" : w.cut === true ? "length" : "stop");
      r.write("data: [DONE]\n\n");
    }
    r.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return Object.assign(self, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    others,
    left,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
    },
  });
};
