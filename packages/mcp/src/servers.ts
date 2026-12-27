// A server named by its own address (`\\server\share`) that this Arroxy has
// never used.  Windows signs in to it with the person's account at the first
// look, so the core refuses an agent's call that names one, or whose Get all
// that is missing goes to one, as `server_unconfirmed`, until the person's yes stands in `serverOk`.  That
// yes is the person's, never the agent's: the adapter takes none the agent
// wrote.  Where the host shows forms it asks them itself; elsewhere the
// refusal says what the person can do.

import { domainToASCII } from "node:url";
import { CallFailed } from "./core.ts";
import { inQuotes } from "./pageWords.ts";
import { Ask, type Host } from "./wait.ts";

type Obj = { readonly [k: string]: unknown };

// Whether an edit sets a setting whose value is a file: cookies, or a tool of one's own.
const setsFile = (payload: Obj): boolean =>
  Array.isArray(payload["batch"]) &&
  (payload["batch"] as ReadonlyArray<{ readonly ref?: Obj } | null>).some(
    (i) => i?.ref?.["_tag"] === "setting" && /^(cookies_file$|tools\.)/.test(String(i.ref["key"])),
  );

// What the call would do there, in the words that open the question.
const asked = (payload: Obj): string => {
  const said = JSON.stringify(payload);
  return said.includes('"library.look_in"')
    ? "Look for moved files on"
    : said.includes('"locate":') || said.includes('"_tag":"file"') || setsFile(payload)
      ? "Take a file from"
      : "of" in payload
        ? "Look at"
        : "Save to";
};

// A name with letters that can pass for others is shown as the network reads it too.
const shown = (server: string): string => {
  const plain = domainToASCII(server);
  return plain === "" || plain === server ? inQuotes(server) : `${inQuotes(server)} (${plain})`;
};

const form = (servers: ReadonlyArray<string>, payload: Obj): Ask["form"] => {
  const one = servers.length === 1;
  const names = new Intl.ListFormat("en").format(servers.map(shown));
  return {
    message: `${asked(payload)} the ${one ? "server" : "servers"} ${names}? Windows signs in to ${one ? "it" : "each"} with your account, so say yes only if you know ${one ? "it" : "them all"}.`,
    requestedSchema: {
      type: "object",
      properties: {
        server: {
          type: "string",
          title: one ? "The server" : "The servers",
          oneOf: [
            { const: "use", title: one ? "Use it" : "Use them" },
            { const: "leave", title: one ? "Don't use it" : "Don't use them" },
          ],
        },
      },
      required: ["server"],
    },
  };
};

/** Whether the form asked was this one. */
export const askedServers = (state: unknown): boolean =>
  Array.isArray((state as { readonly servers?: unknown } | undefined)?.servers);

/**
 * Sends `payload` through `send` without a yes the agent wrote, and with the
 * person's once they gave it to the servers they were shown; asks them when
 * the core wants it and `host` shows forms.  A no, or a closed form, sends
 * nothing.
 */
export const withServers = async <A>(
  payload: Obj,
  { forms, round }: Host,
  send: (payload: Obj) => Promise<A>,
): Promise<A | Ask | Obj> => {
  const { serverOk: _, ...own } = payload;
  const answered = askedServers(round?.state) ? round : undefined;
  if (
    answered !== undefined &&
    !(answered.response.action === "accept" && answered.response.content?.["server"] === "use")
  )
    return { asked: { outcome: "not_sent" } };
  const servers = (answered?.state as { readonly servers?: unknown } | undefined)?.servers;
  try {
    return await send(servers === undefined ? own : { ...own, serverOk: servers });
  } catch (e) {
    if (!(e instanceof CallFailed) || e.body["_tag"] !== "server_unconfirmed" || forms !== true)
      throw e;
    const named = e.body["servers"] as ReadonlyArray<string>;
    // What is missing of a list may go to one more server by now: asked about
    // alone, it joins those the person said yes to before.
    const before = Array.isArray(servers) ? servers : [];
    return new Ask(form(named, own), { servers: [...before, ...named] });
  }
};
