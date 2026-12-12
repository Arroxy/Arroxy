import { describe, expect, it } from "vitest";
import { broken, refs, verdict } from "./refs-check.ts";

describe("refs-check", () => {
  it("finds each kind of reference to an outside record by file and line, wrapped across comment lines too, and skips lookalikes, the lockfile and captured output", () => {
    const files = {
      "packages/core/src/a.ts":
        "// keeps partial files (D41)\n// O1247: a stale row\nx\n// (DESIGN-NOTES.md, Lists)\n" +
        "// as in DESIGN-\n// NOTES.md, and (spec, commit 2,\n// item 6) and the spec, item\n   * 14, not the spec's commits",
      "CONTRIBUTING.md":
        "Weigh it against DESIGN-PRINCIPLES.md.\nSee PRODUCT.md.\nThe slice 5 spec, Slice 7.",
      "packages/shell/src/b.ts":
        'const api = "D3D11"; const id = "ID123"; "DO12" 0xD12 D1234 O12345\n"as-slice 0.2.1"',
      "pnpm-lock.yaml": "integrity: sha512-D12 O1",
      "packages/core/test/captured/probe.json": '{"id": "D12"}',
      "packages/core/test/c.ts":
        "// (the picker spec, C2, G; the part spec, coordinator's\n// call 3)\n// The XDG spec, 4.2, and the HTTP spec, RFC 9110 (the Explore Home spec, 2; the picker spec, G)\n// as the old spec, I think",
    };
    expect(refs(files).map((r) => `${r.path}:${r.line} ${r.text}`)).toEqual([
      "packages/core/src/a.ts:1 D41",
      "packages/core/src/a.ts:2 O1247",
      "packages/core/src/a.ts:4 DESIGN-NOTES",
      "packages/core/src/a.ts:5 DESIGN-NOTES",
      "packages/core/src/a.ts:6 spec, commit 2",
      "packages/core/src/a.ts:7 spec, item 14",
      "CONTRIBUTING.md:1 DESIGN-PRINCIPLES",
      "CONTRIBUTING.md:2 PRODUCT.md",
      "CONTRIBUTING.md:3 slice 5",
      "CONTRIBUTING.md:3 Slice 7",
      "packages/core/test/c.ts:1 picker spec, C2",
      "packages/core/test/c.ts:1 coordinator's call 3",
      "packages/core/test/c.ts:3 Home spec, 2",
      "packages/core/test/c.ts:3 picker spec, G",
    ]);
  });

  it("names each ADR path, ARCHITECTURE.md section and quoted rule that leads nowhere, and ADRs sharing a number, and passes a citation wrapped across comment lines", () => {
    const files = {
      "ARCHITECTURE.md": [
        "# Architecture",
        "",
        "## Lists",
        "",
        "- **An entry's numbers are fixed the first time Arroxy records it,** never read again.",
        "",
        "## Choices, profiles and settings",
        "",
        "- **A task reads the profile's and the user's defaults' versions at its pin.**",
        "",
      ].join("\n"),
      "docs/adr/0001-one-daemon-per-user.md": "# One daemon\n\nSuperseded by 0003-gone.md.",
      "docs/adr/0002-a.md": "",
      "docs/adr/0002-b.md": "",
      "packages/core/src/a.ts": [
        "// See docs/adr/0001-one-daemon-per-user.md and docs/adr/0009-missing.md.",
        "// (ARCHITECTURE.md, Lists) and (ARCHITECTURE.md,",
        "// Choices, profiles and settings).",
        "// (ARCHITECTURE.md, Listings) and (ARCHITECTURE.md, Queue)",
      ].join("\n"),
      "packages/core/src/b.ts": [
        '// (ARCHITECTURE.md, Lists, "An entry\'s numbers are fixed") and (ARCHITECTURE.md, Choices,',
        "// profiles and settings, \"A task reads the profile's … versions at its",
        '// pin") and (ARCHITECTURE.md, Lists, "never read again")',
        '// (ARCHITECTURE.md, Lists, "An entry\'s numbers are kept")',
      ].join("\n"),
    };
    expect(broken(files)).toEqual([
      "ADRs share the number 0002: docs/adr/0002-a.md, docs/adr/0002-b.md",
      "docs/adr/0001-one-daemon-per-user.md:3: docs/adr/0003-gone.md doesn't exist",
      "packages/core/src/a.ts:1: docs/adr/0009-missing.md doesn't exist",
      `packages/core/src/a.ts:4: "ARCHITECTURE.md, Listings) and (ARCHITECTURE.md, Queue)…" names none of its sections`,
      `packages/core/src/a.ts:4: "ARCHITECTURE.md, Queue)…" names none of its sections`,
      `packages/core/src/b.ts:4: ARCHITECTURE.md, Lists doesn't say "An entry's numbers are kept"`,
    ]);
    expect(broken({ "packages/a.ts": "// (ARCHITECTURE.md, Lists)" })).toEqual([
      "packages/a.ts:1: cites ARCHITECTURE.md, which doesn't exist",
    ]);
  });

  it("names each module citation whose file doesn't hold its quoted words or name, or that names no file or several, and passes one whose quote or name only one file of that name holds, or the citing package's own", () => {
    const files = {
      "packages/core/src/tasks.ts": [
        "// Started values: a task keeps the values its",
        "// steps read.",
        "export const noticeActions = () => [];",
      ].join("\n"),
      "packages/renderer/src/tasks.ts": "// Started values, as the task list shows them.",
      "packages/core/src/c.ts": [
        '// (tasks.ts, "Started values: a task keeps the values its steps read") and',
        "// (`tasks.ts`, `noticeActions`); in the core's own package.",
        '// (tasks.ts, "Ended values") and (tasks.ts, `noticeAction`)',
        '// (gone.ts, "x"), and files listed: (`tasks.ts`, `c.ts`)',
      ].join("\n"),
      "docs/d.md": [
        '(tasks.ts, "Started values") and (core/src/tasks.ts, "Started',
        'values") and (tasks.ts, "as the task list … shows")',
      ].join("\n"),
    };
    expect(broken(files)).toEqual([
      'packages/core/src/c.ts:3: no tasks.ts holds "Ended values"',
      "packages/core/src/c.ts:3: no tasks.ts holds `noticeAction`",
      "packages/core/src/c.ts:4: gone.ts names no tracked file",
      'docs/d.md:1: 2 files named tasks.ts hold "Started values" (packages/core/src/tasks.ts, packages/renderer/src/tasks.ts); give enough of its path',
    ]);
  });

  it("fails a tree holding more references than allowed, and passes one holding as many or fewer", () => {
    expect(verdict(11, 10, [])).toEqual([
      expect.stringContaining(
        "11 references to records outside the repository, 1 more than the 10 allowed",
      ),
    ]);
    expect(verdict(10, 10, [])).toEqual([]);
    expect(verdict(3, 10, [])).toEqual([]);
    expect(verdict(3, 10, ["x"])).toEqual(["x"]);
  });
});
