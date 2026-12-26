// YouTube.js sessions, made in one place so none goes out another way
// (ARCHITECTURE.md, Site pages).  Creating one makes no request, the
// library's JavaScript evaluator stays its default, which throws, and its
// platform `fetch` is replaced by one that fails, so a call path that forgot
// the injected `fetch` fails instead of going out direct.

import { Innertube, Log, Platform } from "youtubei.js";

/** The library's version this reader is written against, from the catalog's pin. */
export const LIBRARY_VERSION = "18.3.0";

const refuse = (): Promise<Response> =>
  Promise.reject(new Error("a request went around the reader's own client"));

let locked = false;
const lock = () => {
  if (locked) return;
  locked = true;
  Platform.load({ ...Platform.shim, fetch: refuse as typeof fetch });
  // Warnings reach the reader through the parser's error handler, not the console.
  Log.setLevel(Log.Level.NONE);
};

/**
 * A session that asks nothing at creation: its identity is made here, kept
 * by nothing.  `region` is the core's own; `language`, YouTube's code of the one
 * its pages come in, with the titles their uploaders wrote in it: English
 * unless the user picked another.  Every request goes through `fetch`.
 */
export const makeSession = (
  fetch: typeof globalThis.fetch,
  region: string,
  language = "en",
): Promise<Innertube> => {
  lock();
  return Innertube.create({
    fetch,
    lang: language,
    location: region,
    generate_session_locally: true,
    retrieve_player: false,
    retrieve_innertube_config: false,
    enable_session_cache: false,
  });
};
