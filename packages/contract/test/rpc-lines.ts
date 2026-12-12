// The bytes of `effect/rpc`'s packing that the contract version covers
// (ARCHITECTURE.md, Contract and handshake): what a client sends for a call,
// a refused call and a watch, and what the daemon answers.  The client's
// half is pinned in packages/client/test/rpc.test.ts, the daemon's in
// packages/core/test/rpc.test.ts, both over these lines, so an Effect
// upgrade that changes either side fails until the version is bumped.
//
// Captured: effect 4.1.0, 2026-11-09, by calling through the client's
// `rpcOver` and the daemon's `serveRpc` over a `duplexPair` and printing what
// each wrote.  A request's trace and span ids are random: `ids` stands for
// them.  To capture them again, log what each test collects (`written`) and
// run `npx vitest run packages/core/test/rpc.test.ts packages/client/test/rpc.test.ts`.

export const ids =
  '"traceId":"00000000000000000000000000000000","spanId":"0000000000000000","sampled":true';
// What a client sends: a call, a refused call, a watch and its chunk's Ack.
export const requests = [
  `{"_tag":"Request","id":0,"tag":"call","payload":{"method":"get","payload":{"ref":{"_tag":"queue"}}},${ids},"headers":[]}`,
  `{"_tag":"Request","id":1,"tag":"call","payload":{"method":"edit","payload":{}},${ids},"headers":[]}`,
  `{"_tag":"Request","id":2,"tag":"watch","payload":{"payload":{"of":{"_tag":"queue"}}},${ids},"headers":[]}`,
  `{"_tag":"Ack","requestId":2}`,
];
// What a client sends to end that watch early, as when its consumer stops
// reading it.  Captured: effect 4.1.0, 2026-11-21, the same way, from a
// watch ended by `Stream.take`, its request id set to 2, the watch above.
export const interrupt = `{"_tag":"Interrupt","requestId":2}`;
// What the daemon answers: the call's answer, the refusal, the watch's
// events in one chunk and the watch's end.
export const replies = [
  `{"_tag":"Exit","requestId":0,"exit":{"_tag":"Success","value":{"ok":1}}}`,
  `{"_tag":"Exit","requestId":1,"exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"invalid","problems":[]}}]}}`,
  `{"_tag":"Chunk","requestId":2,"values":[{"n":1},{"n":2}]}`,
  `{"_tag":"Exit","requestId":2,"exit":{"_tag":"Success","value":null}}`,
];
