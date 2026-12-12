// The window's controls come from shadcn: a screen that draws a raw
// <button>, <input>, <select>, <textarea> or <label> skips the states,
// focus ring and sizes `src/components/ui` gives every control. Likewise a
// path cut at its start by hand skips what `PathEnd` gives it: its whole as
// its hint and its place in a right-to-left page. And a link takes the focus
// ring of the pane's other controls, and keeps its words' direction: only one
// that shows a raw address is fixed left to right.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const ui = join(src, "components/ui");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return p === ui ? [] : files(p);
    return p.endsWith(".tsx") ? [p] : [];
  });
}

it("no screen draws a raw button, input, select, textarea or label outside components/ui", () => {
  const raw = files(src).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/<(button|input|select|textarea|label)[\s>/]/g)].map(
      (m) => `${f.slice(src.length)}: <${m[1]}>`,
    ),
  );
  expect(raw).toEqual([]);
});

it("no screen cuts a path's start on its own: every one-line path is a PathEnd", () => {
  const own = files(src)
    .filter((f) => !f.endsWith(join("components", "coded.tsx")))
    .flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/dir=(?:"rtl"|\{"rtl"\})/g)].map(() =>
        f.slice(src.length),
      ),
    );
  expect(own).toEqual([]);
});

// Every `<a>` the screens draw, not a menu item's (`render={<a`).
const anchors = () =>
  files(src).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/(render=\{)?<a(?=[\s>])[^>]*>/g)]
      .filter((m) => m[1] === undefined)
      .map((m) => ({ file: f.slice(src.length), tag: m[0] })),
  );

it("every link a screen draws shows the focus ring", () => {
  expect(
    anchors()
      .filter((a) => !a.tag.includes("focus-visible:ring"))
      .map((a) => a.file),
  ).toEqual([]);
});

it("no link fixes its translated words left to right: only the one that shows an address does", () => {
  expect(
    anchors()
      .filter((a) => a.tag.includes('dir="ltr"'))
      .map((a) => a.file),
  ).toEqual([join("components", "update-details.tsx")]);
});
