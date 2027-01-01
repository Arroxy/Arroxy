// What an area owns, as the served contract shows it with the area on
// and leaves it out with it off (areas.ts).

import { expect, test } from "vitest";
import { served } from "../src/served.ts";
import { type Area, areaParts, partsOff, valuesEnum, withoutOff } from "../src/areas.ts";

type Node = { readonly [k: string]: any };
// Built once per set of off areas: a build takes a while.
const built = new Map<string, ReturnType<typeof served>>();
const servedWith = (off: ReadonlyArray<Area>) => {
  const key = off.join();
  if (!built.has(key)) built.set(key, served(off));
  return built.get(key)!;
};
const defsOf = (off: ReadonlyArray<Area>) => servedWith(off).jsonSchema["$defs"] as Node;
// Every place a name shows in the served contract: as a value or a key.
const names = (off: ReadonlyArray<Area>) => JSON.stringify(servedWith(off));
const pascal = (tag: string) => tag.replace(/(^|_)(.)/g, (_, __, c: string) => c.toUpperCase());
// Of one thing and of a set of them.
const itemPatch = (defs: Node) =>
  (defs["EditItem"]["anyOf"] as ReadonlyArray<Node>)
    .filter((m) => m["properties"]?.["ref"]?.["properties"]?.["_tag"]?.["enum"]?.includes("item"))
    .flatMap((m) => Object.keys(m["properties"]["patch"]["properties"] ?? {}));

test.each(Object.keys(areaParts) as ReadonlyArray<Area>)(
  "the contract a core serves with %s off names none of what it owns, which it names with it on",
  (area) => {
    const parts = areaParts[area];
    const on = names([]);
    const off = names([area]);
    const own = [parts.refs, parts.choices, parts.settings, parts.preferences, parts.codes].flat();
    for (const name of own) {
      expect(on, name).toContain(`"${name}"`);
      expect(off, name).not.toContain(`"${name}"`);
    }
    // By where it stands, since a kind of list or a page may have the name too.
    const actions = (areas: ReadonlyArray<Area>) =>
      servedWith(areas).codes.flatMap((c) => (c.kind === "action" ? [c.code] : []));
    for (const code of parts.actions) {
      expect(actions([])).toContain(code);
      expect(actions([area])).not.toContain(code);
    }
    const [onDefs, offDefs] = [defsOf([]), defsOf([area])];
    const inputs = (defs: Node) =>
      (defs["Input"]["anyOf"] as ReadonlyArray<Node>).map(
        (m) => m["properties"]["_tag"]["enum"][0],
      );
    const planned = (defs: Node) =>
      Object.keys(defs["Planned"]["properties"]["input"]["properties"]);
    for (const f of parts.planned) {
      expect(planned(onDefs)).toContain(f);
      expect(planned(offDefs)).not.toContain(f);
    }
    for (const tag of parts.inputs) {
      expect(inputs(onDefs)).toContain(tag);
      expect(inputs(offDefs)).not.toContain(tag);
    }
    for (const [tag, fields] of Object.entries(parts.where)) {
      const def = `${pascal(tag)}Where`;
      for (const f of fields ?? []) {
        expect(Object.keys(onDefs[def]["properties"])).toContain(f);
        expect(Object.keys(offDefs[def]["properties"])).not.toContain(f);
      }
    }
    for (const f of parts.patch["item"] ?? []) {
      expect(itemPatch(onDefs)).toContain(f);
      expect(itemPatch(offDefs)).not.toContain(f);
    }
    // What an edit's intent takes, in whichever of its forms.
    const takes = (defs: Node, intent: string) =>
      (defs["EditItem"]["anyOf"] as ReadonlyArray<Node>)
        .map((m) => m["properties"]?.["patch"]?.["properties"]?.[intent])
        .flatMap((x?: Node) => (x?.["anyOf"] ?? [x ?? {}]) as ReadonlyArray<Node>)
        .flatMap((form) => Object.keys(form["properties"] ?? {}));
    for (const [intent, fs] of Object.entries(parts.forms))
      for (const f of fs) {
        expect(takes(onDefs, intent)).toContain(f);
        expect(takes(offDefs, intent)).not.toContain(f);
      }
    const values: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
      ...Object.entries(parts.values).map(([key, vs]) => [valuesEnum(key), vs] as const),
      ["BuiltInCode", parts.builtIns],
      ["Sort", parts.sorts],
      ...Object.entries(parts.enums),
      ...Object.entries(parts.fields).map(
        ([tag, fs]) => [`${pascal(tag)}Field`, fs ?? []] as const,
      ),
    ];
    for (const [def, vs] of values)
      for (const v of vs) {
        expect(onDefs[def]["enum"]).toContain(v);
        expect(offDefs[def]?.["enum"] ?? []).not.toContain(v);
      }
    // Of whichever records they group.
    const groupKeys = (defs: Node) =>
      Object.keys(defs).flatMap((d) => (d.endsWith("GroupKey") ? defs[d]["enum"] : []));
    for (const g of parts.groupBy) {
      expect(groupKeys(onDefs)).toContain(g);
      expect(groupKeys(offDefs)).not.toContain(g);
    }
  },
);

test("an area off leaves the others' parts served", () => {
  const off = names(["transcript_search"]);
  expect(off).toContain('"site_page"');
  expect(off).toContain('"related_videos"');
  expect(off).toContain('"passage"');
  expect(off).not.toContain('"hits"');
});

test("an answer leaves out an off area's actions, in a list or alone, an action whose call names what it owns, and its choices", () => {
  const off = partsOff(["youtube_view", "transcripts"]);
  const record = {
    _tag: "item",
    resolved: { "extras.transcript": { value: false }, folder: { value: "/x" } },
    actions: [
      { code: "follow_channel", call: { method: "edit" } },
      {
        code: "open_page",
        call: { method: "get", payload: { ref: { _tag: "site_page", address: "a" } } },
      },
      { code: "retry", call: { method: "edit" } },
    ],
    profileActions: [
      {
        code: "update_profile",
        call: { method: "edit", payload: { patch: { "extras.transcript": true } } },
      },
    ],
    setBy: [
      { choice: "kind", profile: "a", value: "transcript" },
      { choice: "kind", profile: "b", value: "audio" },
    ],
    fix: { code: "follow_channel", call: { method: "edit" } },
  };
  expect(withoutOff(record, off)).toEqual({
    _tag: "item",
    resolved: { folder: { value: "/x" } },
    actions: [{ code: "retry", call: { method: "edit" } }],
    profileActions: [],
    setBy: [{ choice: "kind", profile: "b", value: "audio" }],
  });
});
