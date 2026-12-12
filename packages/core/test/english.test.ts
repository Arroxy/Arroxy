import { expect, it } from "vitest";
import { failures, notices } from "@arroxy/contract/codes";
import { english } from "../src/english.ts";

// The core's messages name an engine by its tool's name, by its site's,
// or, for work Arroxy does itself, as Arroxy, and a key with no name, as
// the generic site's host, reads as itself; the params keep the key.
it("the core's English names an engine by its tool's or its site's name, Arroxy's own as Arroxy, and a site it has no name for reads as itself", () => {
  expect(english(failures.engine_error.message, { engine: "ffmpeg", output: "" })).toBe(
    "FFmpeg failed",
  );
  for (const engine of ["arroxy", "share", "thumbnails"])
    expect(english(failures.engine_error.message, { engine, output: "" })).toBe("Arroxy failed");
  expect(english(failures.engine_error.message, { engine: "fixture", output: "" })).toBe(
    "Fixture site failed",
  );
  const params = { site: "example.org" };
  expect(english(notices.site_proof_missing.message, params)).toMatch(
    /^Went without example\.org's/,
  );
  expect(params).toEqual({ site: "example.org" });
});
