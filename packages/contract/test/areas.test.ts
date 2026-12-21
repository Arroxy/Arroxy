// What an area owns, as the served contract shows it with the area on
// and leaves it out with it off (areas.ts).

import { expect, test } from "vitest";
import { served } from "../src/served.ts";
import { type Area, areaParts, partsOff, withoutOff } from "../src/areas.ts";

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
const itemPatch = (defs: Node) =>
  Object.keys(
    (defs["EditItem"]["anyOf"] as ReadonlyArray<Node>).find((m) =>
      m["properties"]?.["ref"]?.["properties"]?.["_tag"]?.["enum"]?.includes("item"),
    )?.["properties"]["patch"]["properties"] ?? {},
  );

test.each(Object.keys(areaParts) as ReadonlyArray<Area>)(
  "the contract a core serves with %s off names none of what it owns, which it names with it on",
  (area) => {
    const parts = areaParts[area];
    const on = names([]);
    const off = names([area]);
    for (const name of [...parts.refs, ...parts.choices, ...parts.settings, ...parts.actions]) {
      expect(on, name).toContain(`"${name}"`);
      expect(off, name).not.toContain(`"${name}"`);
    }
    const [onDefs, offDefs] = [defsOf([]), defsOf([area])];
    for (const [tag, fields] of Object.entries(parts.where)) {
      const def = `${tag.replace(/(^|_)(.)/g, (_, __, c: string) => c.toUpperCase())}Where`;
      for (const f of fields ?? []) {
        expect(Object.keys(onDefs[def]["properties"])).toContain(f);
        expect(Object.keys(offDefs[def]["properties"])).not.toContain(f);
      }
    }
    for (const f of parts.patch["item"] ?? []) {
      expect(itemPatch(onDefs)).toContain(f);
      expect(itemPatch(offDefs)).not.toContain(f);
    }
    for (const g of parts.groupBy) {
      expect(onDefs["ResultGroupKey"]["enum"]).toContain(g);
      expect(offDefs["ResultGroupKey"]["enum"]).not.toContain(g);
    }
  },
);

test("an area off leaves the others' parts served", () => {
  const off = names(["transcripts"]);
  expect(off).toContain('"site_page"');
  expect(off).toContain('"related_videos"');
  expect(off).not.toContain('"passage"');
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
    fix: { code: "follow_channel", call: { method: "edit" } },
  };
  expect(withoutOff(record, off)).toEqual({
    _tag: "item",
    resolved: { folder: { value: "/x" } },
    actions: [{ code: "retry", call: { method: "edit" } }],
    profileActions: [],
  });
});
