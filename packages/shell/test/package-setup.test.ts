import { expect, it } from "vitest";
import { refusal } from "./package.setup.ts";

// Each case names a built package, as CI's run does, but the last.
const here = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, virtual = false) =>
  refusal({ platform, env: { ARROXY_PACKAGE: "/pkg", ...env }, virtual: () => virtual }) ===
  undefined
    ? "runs"
    : "refuses";

it("the package tests refuse on a person's Mac, and run in CI, in a virtual Mac, off macOS, or where ARROXY_PACKAGE_TESTS_HERE=1 says so, and never stop a run that names no package", () => {
  expect([
    here("darwin", {}),
    here("darwin", { CI: "false" }),
    here("darwin", { ARROXY_PACKAGE_TESTS_HERE: "0" }),
    here("darwin", { CI: "true" }),
    here("darwin", {}, true),
    here("darwin", { ARROXY_PACKAGE_TESTS_HERE: "1" }),
    here("linux", {}),
    here("win32", {}),
    here("darwin", { ARROXY_PACKAGE: undefined }),
  ]).toEqual(["refuses", "refuses", "refuses", "runs", "runs", "runs", "runs", "runs", "runs"]);
  expect(
    refusal({ platform: "darwin", env: { ARROXY_PACKAGE: "/pkg" }, virtual: () => false }),
  ).toMatch(/Dock.*ARROXY_PACKAGE_TESTS_HERE=1/);
});
