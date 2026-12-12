// Only a user's app on the user's own data folder asks its core to
// import old Arroxy's settings, so a dev or test core never reads a real
// user's old Arroxy.

import { expect, it } from "vitest";
import { oldArroxyArgs } from "../src/oldArroxy.ts";

it.each([
  ["a user's app on the user's own data folder", ["--old-arroxy"], undefined, true],
  ["a user's app on a folder --data or ARROXY_DATA names", [], undefined, false],
  ["a checkout's app, even on the user's own data folder", [], "/Users/jo/arroxy", true],
] as const)("from %s, the core is started with %j", (_, args, checkout, ownDataFolder) => {
  expect(oldArroxyArgs({ checkout, ownDataFolder })).toEqual(args);
});
