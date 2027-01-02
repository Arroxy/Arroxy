// The list's models from the pins and the measurements this repository holds.

import { expect, it } from "vitest";
import { decodeList, encodeList, forCore } from "../../packages/manifest/src/manifest.ts";
import { tinyasrFiles } from "../../packages/engine-tinyasr/src/tinyasr.ts";
import { tinytranslateFiles } from "../../packages/engine-tinytranslate/src/tinytranslate.ts";
import { changesOnly } from "../tools/publish.ts";
import { everyModel, withPrograms } from "./update.ts";

it("lists every file each language's engine asks for, in a list a core reads whole", () => {
  const models = everyModel();
  const decoded = decodeList(
    encodeList({
      format: 1,
      sequence: 1,
      expires: "2099-01-01T00:00:00Z",
      hosts: [],
      tools: {},
      models,
      refused: [],
      orders: {},
      consentRegions: [],
      extensionStores: [],
    }),
  );
  expect(decoded._tag === "ok" && decoded.list.models).toEqual(models);
  const { tinyasr, tinytranslate } = models;
  const listed = (m: typeof tinyasr, files: ReadonlyArray<string> | undefined) =>
    files !== undefined && files.length > 0 && files.every((f) => Object.hasOwn(m!.files, f));
  expect(listed(tinyasr, tinyasrFiles(tinyasr!.needs))).toBe(true);
  for (const l of Object.keys(tinyasr!.marks))
    expect(listed(tinyasr, tinyasrFiles(tinyasr!.needs, l)), l).toBe(true);
  for (const l of Object.keys(tinytranslate!.marks))
    expect(listed(tinytranslate, tinytranslateFiles(tinytranslate!.needs, l, "en")), l).toBe(true);
});

it("lists the programs that run the models for the Arroxys that have a use for them, its pre-releases too, as one change publishing takes", () => {
  const before = {
    format: 1,
    sequence: 1,
    expires: "2099-01-01T00:00:00Z",
    hosts: ["https://files.test/tools"],
    tools: {},
    refused: [],
    orders: {},
    consentRegions: [],
    extensionStores: [],
  } as const;
  const file = (archive: string) => ({ archive, size: 1, sha256: "0".repeat(64) });
  const after = withPrograms(before, {
    tinyasr: {
      version: "2026.12.30-1",
      licence: "MIT",
      program: {
        ...file("tinyasr.tar.br"),
        files: { program: "program.mjs", wasm: "tinyasr.wasm" },
      },
      source: file("tinyasr-source.tar"),
      needs: {},
      models: {},
    },
  });
  const decoded = decodeList(encodeList(after));
  if (decoded._tag === "bad") throw new Error(decoded.why);
  const builds = (core: string) =>
    forCore(decoded.list, core).tools["tinyasr"]?.versions.map(
      (v) => v.platforms["win32-x64"]?.url,
    );
  expect(builds("1.4.3") ?? []).toEqual([]);
  for (const core of ["1.5.0-beta.1", "1.5.0", "1.6.2"])
    expect(builds(core), core).toEqual(["https://files.test/tools/tinyasr.tar.br"]);
  const change = { _tag: "tool", builds: { tinyasr: "2026.12.30-1" }, again: true } as const;
  expect(() => changesOnly(before, decoded.list, change)).not.toThrow();
});
