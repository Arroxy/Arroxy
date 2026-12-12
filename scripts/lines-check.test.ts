import { describe, expect, it } from "vitest";
import { longLines } from "./lines-check.ts";

describe("lines-check", () => {
  it("refuses a line over 400 characters and names its file, line and length", () => {
    const files = {
      "ARCHITECTURE.md": `# A\n\n- **Rule.** ${"word ".repeat(80)}\n`,
      "DESIGN.md": `${"a".repeat(401)}\r\n`,
    };
    expect(longLines(files)).toEqual([
      "ARCHITECTURE.md:3 (412 characters)",
      "DESIGN.md:1 (401 characters)",
    ]);
  });

  it("lets through a line of 400 characters and a table row of any length", () => {
    const files = {
      "DESIGN.md": `${"a".repeat(400)}\n| ${"cell ".repeat(100)}|\n  | ${"cell ".repeat(100)}|\n`,
    };
    expect(longLines(files)).toEqual([]);
  });
});
