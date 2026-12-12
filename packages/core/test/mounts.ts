// A fixed mount table, for a Host in a test no mount is about: on Windows
// the real one is read by running `mountvol` and `net use`, each given 5 s
// to answer, as long as a test's whole limit, and each read costs process
// starts everywhere.  Hand-written, modeled on macOS's root line.  On macOS
// and Linux every path lands on the root, whose ID is never read; on
// Windows it lists no drive, so each path lands on its drive letter as one
// `mountvol` leaves out, with no volume ID.
import { Effect } from "effect";
import type { Mount } from "../src/host.ts";

export const fixedMounts: Effect.Effect<ReadonlyArray<Mount>> = Effect.succeed([
  { point: "/", type: "apfs", source: "/dev/disk1" },
]);
