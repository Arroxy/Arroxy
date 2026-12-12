// What a client builds its commands from, read from the schema a core
// serves.  A newer core's choice and action reaching clients is tested
// where the CLI builds from it (packages/cli/test).

import { expect, it } from "vitest";
import { served } from "@arroxy/contract/served";
import { readSchema } from "../src/schema.ts";

const typeOf = (view: ReturnType<typeof readSchema>, type: string) =>
  view.types.find((t) => t.type === type)!;
const codes = (view: ReturnType<typeof readSchema>, type: string) =>
  typeOf(view, type).actions.map((a) => a.code);

it("gives each record type its filters, patch fields and only the actions it offers, and the choices, never an older core's value", () => {
  const view = readSchema(served());
  expect(view.types.map((t) => t.type)).toEqual(
    expect.arrayContaining(["task", "add", "queue", "profile", "setting", "signin", "device"]),
  );
  const state = typeOf(view, "task").filters!.find((f) => f.key === "state")!;
  expect(state).toMatchObject({ takes: ["word"], list: true });
  expect(state.words).toEqual(expect.arrayContaining(["failed", "done", "cancelled"]));
  expect(codes(view, "task")).toEqual(expect.arrayContaining(["cancel", "retry", "resume_add"]));
  expect(codes(view, "task")).not.toContain("retry_tool");
  expect(codes(view, "queue")).toEqual(expect.arrayContaining(["pause_downloads", "retry_tool"]));
  expect(codes(view, "queue")).not.toContain("cancel");
  // One code offered once per output: told apart by its params.
  const drop = typeOf(view, "task").actions.find((a) => a.code === "drop_extra")!;
  expect(drop.params).toEqual([expect.objectContaining({ key: "output", takes: ["word"] })]);
  // A sign-in's patch: its mode is one of a few words, use of the sign-in one of a few words.
  expect(typeOf(view, "signin").variants[0]!.spec).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: "mode", takes: ["word"] }),
      expect.objectContaining({ key: "use", takes: ["word"] }),
    ]),
  );
  // A choice takes its own values; `ask` and `accepted` are every choice's, not listed,
  // nor is a value only an older core wrote, which the core still takes.
  expect(view.choices.find((c) => c.key === "quality.codec")!.words).toEqual([
    "any",
    "av1",
    "vp9",
    "h264",
    "h265",
  ]);
  const height = view.choices.find((c) => c.key === "quality.height")!;
  expect(height.takes).toEqual(expect.arrayContaining(["integer", "word"]));
  expect(height.words).not.toContain("ask");
  expect(height.words).not.toContain("accepted");
  expect(view.choices.find((c) => c.key === "filter.duration")!.takes).toEqual(["json"]);
  // A choice this core knows but doesn't act on is never offered.
  expect(view.choices.map((c) => c.key)).toContain("seedLimit");
  const without = readSchema({
    ...served(),
    notBuilt: { choices: ["seedLimit"], settings: [] },
  } as never);
  expect(without.choices.map((c) => c.key)).not.toContain("seedLimit");
  expect(without.choices.map((c) => c.key)).toContain("quality.height");
});

// The contract's Gentle (values.ts): a level, or `custom` with a factor
// that need not be whole; the sound tracks choice: a word, or `selected`
// with a list of languages.
it("reads a value that is a word or a tagged value of typeable fields as its words and its tagged members, each with its fields and what it means", () => {
  const view = readSchema(served());
  const gentle = typeOf(view, "setting").variants.find((v) => v.ref[0]!.words[0] === "gentle")!;
  expect(gentle.spec[0]).toMatchObject({
    key: "value",
    takes: ["json"],
    words: ["off", "balanced", "careful", "custom"],
    tagged: [
      {
        tag: "custom",
        description: expect.any(String),
        parts: [expect.objectContaining({ key: "factor", takes: ["number"], list: false })],
      },
    ],
  });
  const tracks = view.choices.find((c) => c.key === "soundTracks")!;
  expect(tracks.words).toEqual(["auto", "single", "selected", "all"]);
  expect(tracks.tagged?.find((m) => m.tag === "selected")?.parts).toEqual([
    expect.objectContaining({ key: "languages", takes: ["string"], list: true }),
  ]);
});

// A core that renamed what clients read its records and queries by, under
// a contract version that still matches, would leave a client with fewer
// commands and no word of why: the client refuses to build from it.
it("refuses a core's schema that lacks what clients read it by, and this core's has all of it", () => {
  expect(() => readSchema(served())).not.toThrow();
  const renamed = served() as unknown as { jsonSchema: { $defs: Record<string, unknown> } };
  renamed.jsonSchema.$defs["FindQueries"] = renamed.jsonSchema.$defs["FindQuery"];
  delete renamed.jsonSchema.$defs["FindQuery"];
  expect(() => readSchema(renamed as never)).toThrow(
    expect.objectContaining({ missing: ["FindQuery"] }),
  );
});

// A client shows each typeable field as a flag, a form field or a tool
// param with its description; one served without becomes a bare name
// nobody new to Arroxy can read.
it("describes every field a person can type, each filter, record field, action param and choice, and a description never changes what it takes", () => {
  const view = readSchema(served());
  const bare = [
    ...view.types.flatMap((t) => [
      ...(t.filters ?? []).map((f) => [`${t.type} filter`, f] as const),
      ...t.variants.flatMap((v) => v.spec.map((f) => [`${t.type} field`, f] as const)),
      ...t.actions.flatMap((a) => a.params.map((f) => [`${a.code} param`, f] as const)),
    ]),
    ...view.choices.map((f) => ["choice", f] as const),
  ]
    .filter(([, f]) => !f.takes.includes("json") && f.description === undefined)
    .map(([where, f]) => `${where} ${f.key}`);
  expect([...new Set(bare)]).toEqual([]);
  // A description on a field whose type is a shared schema serializes as
  // `allOf`; each way one is attached still leaves a typeable field: an
  // optional filter, a record field and a required action param.
  expect(typeOf(view, "task").filters!.find((f) => f.key === "reach")).toMatchObject({
    takes: ["string"],
  });
  expect(typeOf(view, "signin").variants[0]!.spec.find((f) => f.key === "mode")).toMatchObject({
    takes: ["word"],
  });
  const take = typeOf(view, "task").actions.find((a) => a.code === "take_kind")!;
  expect(take.params).toEqual([
    expect.objectContaining({ key: "kind", takes: ["word"], description: expect.any(String) }),
  ]);
});

it("names the record types a client creates from scratch", () => {
  const view = readSchema(served());
  expect(view.types.filter((t) => t.creates).map((t) => t.type)).toEqual(
    expect.arrayContaining(["profile", "add"]),
  );
  expect(typeOf(view, "task").creates).toBe(false);
});
