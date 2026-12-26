import { describe, expect, it } from "vitest";
import { electronBehind, knownHoles, openBehind } from "./behind.ts";

const NOW = Date.parse("2026-12-26T00:00:00Z");

describe("the Electron a release must have", () => {
  // Hand-written, in the shape of npm's `time`.
  const published = {
    "45.2.2": "2026-11-03T18:00:00Z",
    "45.8.9": "2026-12-15T18:00:00Z",
    "45.8.10": "2026-12-18T18:00:00Z",
    "45.8.11": "2026-12-20T18:00:00Z",
    "46.0.0-beta.3": "2026-12-01T18:00:00Z",
  };
  const major46 = { ...published, "46.0.0": "2026-12-16T18:00:00Z" };

  it.each([
    ["a newer version has been out for a week", "45.2.2", published, ["45.8.10"]],
    ["it is the newest out for a week, though a younger one is out", "45.8.10", published, []],
    ["it is younger than a week itself", "45.8.11", published, []],
    [
      "its major and a newer one both have newer ones: each is named",
      "45.2.2",
      major46,
      ["45.8.10", "46.0.0"],
    ],
    ["only a newer major is newer", "45.8.10", major46, ["46.0.0"]],
  ])("when %s", (_n, pin, times, wanted) => {
    expect(electronBehind(pin, times, NOW).map((b) => b.name)).toEqual(wanted);
  });
});

describe("the known holes in what ships", () => {
  // Captured from `pnpm audit --prod --json`, pnpm 12.16.1, 2026-12-25, less an advisory's own id and link.
  const audit = {
    advisories: {
      "1253787": {
        findings: [
          {
            version: "8.1.0",
            paths: ["packages__bgutils>jsdom>parse5"],
            dev: false,
            optional: false,
            bundled: false,
          },
        ],
        title: "parse5: denial of service through incorrect low-surrogate pairing",
        module_name: "parse5",
        vulnerable_versions: ">=7.0.0 <8.1.1",
        patched_versions: ">=8.1.1",
        severity: "high",
        github_advisory_id: "GHSA-wp8c-jm64-5g84",
      },
    },
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0 },
      totalDependencies: 177,
    },
  };

  it("are each named with its version, its fix and what ships it", () => {
    const [hole, ...more] = knownHoles(audit);
    expect(more).toEqual([]);
    expect(hole?.name).toBe("GHSA-wp8c-jm64-5g84");
    for (const part of [
      "parse5 8.1.0",
      ">=8.1.1",
      "packages__bgutils>jsdom>parse5",
      "the bgutils tool must also be published again",
    ])
      expect(hole?.said).toContain(part);
  });

  it("can't be told from an audit that looked at nothing, or that names fewer than it counts, as when pnpm's settings ignore one", () => {
    expect(() => knownHoles({ ...audit, advisories: {} })).toThrow(/counts 1/);
    expect(() => knownHoles({ error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE" } })).toThrow();
    expect(() => knownHoles({ advisories: {}, metadata: { totalDependencies: 0 } })).toThrow();
  });
});

describe("a candidate that ships something behind", () => {
  const late = [
    { name: "46.0.0", said: "Electron is 45.8.10" },
    { name: "GHSA-1", said: "a has a hole" },
  ];

  it("is refused as a release until the reason names each thing, whole, and is then recorded with both", () => {
    expect(openBehind([], undefined, false)).toEqual({ say: [] });
    expect(openBehind(late, undefined, false).refused).toContain("a has a hole");
    for (const why of ["46.0.0 breaks sign-ins", "46.0.0 breaks sign-ins, see GHSA-12", "46.0.01"])
      expect(openBehind(late, why, false).refused, why).toMatch(/names .*GHSA-1$/);
    const why = "GHSA-1: a file we never open. Not 46.0.0.";
    expect(openBehind(late, why, false)).toMatchObject({
      say: [expect.stringContaining("45.8.10"), expect.stringContaining("a has a hole")],
      record: { said: "Electron is 45.8.10; a has a hole", despite: why },
    });
    expect(openBehind(late, why, false).refused).toBeUndefined();
  });

  it("opens as a dry run, saying what a release would be refused for", () => {
    const dry = openBehind(late, undefined, true);
    expect(dry.refused).toBeUndefined();
    expect(dry.say.join("\n")).toContain("a has a hole");
  });
});
