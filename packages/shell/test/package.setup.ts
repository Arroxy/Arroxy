// The package tests' one setup: on macOS they refuse to run on a person's
// Mac.  They open the built Arroxy.app, which, as a regular app, shows in
// the Dock and takes focus whenever its window opens; a package can't hide
// from the Dock without changing what users get.  So on macOS they run in
// CI or a virtual machine (a Tart VM), or where whoever runs them says so
// with `ARROXY_PACKAGE_TESTS_HERE=1`.
import { execFileSync } from "node:child_process";

/** Why the package tests won't run here, or undefined where they may. */
export const refusal = (facts: {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  /** Whether this Mac is a virtual machine (`kern.hv_vmm_present`). */
  readonly virtual: () => boolean;
}): string | undefined =>
  // With no package named, the package tests stop at their own error and
  // open nothing; a setup that throws would stop every project's tests.
  facts.env["ARROXY_PACKAGE"] === undefined ||
  facts.platform !== "darwin" ||
  facts.env["CI"] === "true" ||
  facts.env["ARROXY_PACKAGE_TESTS_HERE"] === "1" ||
  facts.virtual()
    ? undefined
    : "The package tests open the built Arroxy.app, which shows in the Dock and takes focus on this Mac. Run them in CI or a Tart VM, or set ARROXY_PACKAGE_TESTS_HERE=1 to run them here anyway.";

// macOS says it runs under a hypervisor in `kern.hv_vmm_present`, which
// Apple doesn't document: 0 on a Mac itself, 1 under Virtualization.framework,
// as in a Tart VM.  A Mac that can't say counts as not virtual, so it refuses.
const virtualMac = () => {
  try {
    return (
      execFileSync("/usr/sbin/sysctl", ["-n", "kern.hv_vmm_present"], {
        encoding: "utf8",
      }).trim() === "1"
    );
  } catch {
    return false;
  }
};

export default function setup() {
  const why = refusal({ platform: process.platform, env: process.env, virtual: virtualMac });
  if (why === undefined) return;
  // Printed too: vitest's report of a setup's error can lose its message.
  console.error(why);
  throw new Error(why);
}
