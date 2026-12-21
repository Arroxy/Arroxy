// What the front refuses to serve: its own bugs, never a client's input;
// and what its watches open in the modules they read.

import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { AnyRecord } from "@arroxy/contract/records";
import { encode } from "../src/front.ts";

describe("an answer the front sends", () => {
  // Cancel is never served on a sign-in, so a core that put it there
  // has a bug, which no client should have to judge.
  it.effect("dies on an action its record type isn't served on, before encoding", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        encode(AnyRecord, {
          _tag: "signin",
          ref: { _tag: "signin", site: "youtube" },
          actions: [{ code: "cancel", message: "Cancel", call: { _tag: "edit", batch: [] } }],
        }),
      );
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(
        'Actions off their record types: [["cancel","signin"]]',
      );
    }),
  );
});
