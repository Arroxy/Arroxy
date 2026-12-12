// What the `bgutils` tool's minter and Sites say to each other, one JSON
// object per line: Sites writes to the minter's stdin, the minter to its
// stdout.  Anything else the minter prints, on either stream, is not a
// message.
//
// Sites starts it with `start`.  The minter makes no request itself: each
// one it needs is a `fetch`, which Sites makes on the attempt's route and
// answers with a `response`.  It answers `ready` once BotGuard has run and
// YouTube has given it an integrity token, which lasts `ttl` seconds, or
// `failed` and exits.  After `ready`, each `mint` gets its `proof`, with no
// `proof` when the minter couldn't make one.

export interface Start {
  // The page the challenge is read from, YouTube's home page; the
  // integrity token's request goes to the same origin.
  readonly home: string;
  readonly userAgent: string;
}
export interface Fetch {
  readonly id: number;
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: { readonly [name: string]: string };
  readonly body?: string;
}
export type Response =
  | { readonly id: number; readonly status: number; readonly body: string }
  | { readonly id: number; readonly error: string };

export type ToMinter =
  | { readonly start: Start }
  | { readonly response: Response }
  | { readonly mint: { readonly id: number; readonly binding: string } };
export type FromMinter =
  | { readonly fetch: Fetch }
  | { readonly ready: { readonly ttl: number } }
  | { readonly failed: { readonly reason: string } }
  | { readonly proof: { readonly id: number; readonly proof?: string } };
