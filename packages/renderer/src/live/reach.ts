// How this window reaches its core. In the desktop app, through the shell's
// preload, which proves the page and names the daemon's endpoint; in a
// browser, through the dev server's same-origin path (`dev/core.ts`), so a
// page opened on another device reaches it the same way.
import { languageShown } from "@arroxy/client/language";
import type { Reach } from "@arroxy/client/live";
import type { Prover } from "@arroxy/client/session";
import { bridge } from "./bridge";

// The dev server's prover: the nonces out, the client's proof back.
const sameOriginProver: Prover = {
  kinds: ["token_hmac"],
  prove: async (proof) => {
    const r = await fetch("/core/prove", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(proof),
    });
    if (!r.ok) throw new Error(`The dev server couldn't prove this page: ${r.status}`);
    return (await r.json()) as Awaited<ReturnType<Prover["prove"]>>;
  },
};

export const reachOf = (): Reach => {
  const shell = bridge();
  if (shell)
    return {
      endpoint: shell.endpoint,
      prover: shell.prover,
      translated: shell.translated,
      startsCore: true,
      client: "renderer",
      language: navigator.language,
      shown: languageShown(undefined, navigator.languages).shown,
    };
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return {
    endpoint: async () => `${scheme}//${location.host}/core/socket`,
    prover: sameOriginProver,
    client: "renderer",
    language: navigator.language,
    shown: languageShown(undefined, navigator.languages).shown,
  };
};

/**
 * Where this window reads the core's playback paths (`/play/…`) from: beside
 * the endpoint it reaches the core at, over HTTP: the daemon's own loopback
 * server in the desktop app, and the dev server's same-origin `/core/` in a
 * browser (`dev/core.ts`); none while the app's daemon names no endpoint.
 */
export const playBase = async (): Promise<URL | undefined> => {
  const at = await reachOf().endpoint();
  if (typeof at !== "string") return undefined;
  const u = new URL(".", at);
  u.protocol = u.protocol === "wss:" ? "https:" : "http:";
  return u;
};
