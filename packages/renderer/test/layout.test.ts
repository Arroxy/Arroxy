// What the window's source keeps so every language fits it, right to left
// included: no physical-direction class, a directional icon that mirrors, and
// no English written into the markup instead of a catalog.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const root = new URL("../src/", import.meta.url);
const sources = (dir = ""): ReadonlyArray<string> =>
  readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? sources(`${dir}${d.name}/`)
      : /\.(tsx|css)$/.test(d.name)
        ? [`${dir}${d.name}`]
        : [],
  );
const files = sources().map((f) => [f, readFileSync(new URL(f, root), "utf8")] as const);

/** Every class-like token of a source, with the line it is on. */
const tokens = (code: string) =>
  code
    .split("\n")
    .flatMap((line, i) =>
      /^\s*(?:\/\/|\/?\*)/.test(line)
        ? []
        : line.split(/[\s"'`]+/).map((token) => [i + 1, token] as const),
    );

/** A class without its variants (`md:`, `group-data-[x]:`, `[&_p]:`): what follows the last colon outside brackets. */
const lastPart = (token: string) => {
  let depth = 0;
  let at = -1;
  for (const [i, c] of [...token].entries()) {
    if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === ":" && depth === 0) at = i;
  }
  return token.slice(at + 1);
};

// Tailwind's physical utilities, each with the logical one to use.
const physical =
  /^(?:-?(?:ml|mr|pl|pr|left|right|scroll-ml|scroll-mr)-[\w./[\]()%-]+|text-(?:left|right)|float-(?:left|right)|rounded-(?:l|r|tl|tr|bl|br)(?:-[\w./[\]]+)?|border-(?:l|r)(?:-[\w./[\]]+)?|space-x-reverse)$/;

it("positions and spaces with start and end, never left and right, so a right-to-left window mirrors", () => {
  const found = files.flatMap(([f, code]) =>
    tokens(code).flatMap(([line, token]) => {
      // `data-[side=left]:` names a popup's side, which the window flips itself.
      const utility = lastPart(token).replace(/^!|!$/g, "");
      return physical.test(utility) && !token.includes("data-[side=")
        ? [`${f}:${line}: ${token}`]
        : [];
    }),
  );
  expect(found).toEqual([]);
});

// Tailwind's logical inline utilities: each follows the direction of the element it is on.
const logical =
  /^(?:-?(?:ms|me|ps|pe|start|end|inset-s|inset-e|scroll-ms|scroll-me|scroll-ps|scroll-pe)-[\w./[\]()%-]+|text-(?:start|end)|float-(?:start|end)|rounded-(?:s|e|ss|se|es|ee)(?:-[\w./[\]]+)?|border-(?:s|e)(?:-[\w./[\]]+)?)$/;

/** The JSX tags that set their own `dir` and place or space by start and end, which then follow that `dir`, not the window's. */
const ownDirLogical = (code: string) =>
  [...code.matchAll(/<[A-Za-z][\w.]*\b[^<>]*(?<![\w-])dir=[^<>]*>/g)]
    .filter(([tag]) =>
      tag.split(/[\s"'`{}]+/).some((t) => logical.test(lastPart(t).replace(/^!|!$/g, ""))),
    )
    .map(([tag]) => tag.replaceAll(/\s+/g, " ").slice(0, 90));

it("never places or spaces by start and end the element that sets its own direction, so a box set left to right inside a right-to-left window still sits where the window puts it", () => {
  const found = files.flatMap(([f, code]) => ownDirLogical(code).map((tag) => `${f}: ${tag}`));
  expect(found).toEqual([]);
});

it("sees an element that sets its own direction and is placed by start or end, and not one whose direction only its contents take", () => {
  expect(
    ownDirLogical('<span className="absolute end-3 top-1/2" dir="ltr" aria-hidden>'),
  ).toHaveLength(1);
  expect(ownDirLogical('<Input className="h-8 ps-8 font-mono" dir="ltr" />')).toHaveLength(1);
  expect(ownDirLogical('<span className="absolute end-3 top-1/2" aria-hidden>')).toEqual([]);
  expect(ownDirLogical('<span dir="ltr">')).toEqual([]);
  expect(ownDirLogical('<div data-dir="x" className="ms-2">')).toEqual([]);
  expect(ownDirLogical('<code className="rounded-sm px-2" dir="ltr">')).toEqual([]);
});

it("mirrors each arrow and chevron that points along the reading direction", () => {
  const found = files.flatMap(([f, code]) =>
    [
      ...code.matchAll(
        /<(?:Chevron(?:Left|Right)|Arrow(?:Left|Right)|PanelLeft|PanelRight)(?:Icon)?\b[^>]*>/g,
      ),
    ]
      .filter(([tag]) => !/\brtl:/.test(tag))
      .map(([tag]) => `${f}: ${tag.slice(0, 60)}`),
  );
  expect(found).toEqual([]);
});

it("writes no English in a label, a title or a placeholder, which the catalog words", () => {
  const found = files.flatMap(([f, code]) =>
    // The dev screens are no part of a shipped window; an address is no word.
    [...code.matchAll(/\b(?:aria-label|title|placeholder|alt)="([^"{:]*[A-Za-z]{3}[^"{:]*)"/g)]
      .filter(() => !f.startsWith("dev/"))
      .map(([, text]) => `${f}: ${text}`),
  );
  expect(found).toEqual([]);
});

/** The JSX elements, other than `<bdi>` and `<OneLine>`, whose only child is a user's or a site's text read off a record. */
const unisolated = (code: string) =>
  [
    ...code.matchAll(
      /<(?!bdi\b|OneLine\b)[A-Za-z][\w.]*\b[^<>]*>\s*\{(?!asking\.|text\.)\w+(?:\??\.\w+)*\??\.(?:title|channel|uploader|filename|fileName)\}\s*<\//g,
    ),
  ].map(([tag]) => tag.replaceAll(/\s+/g, " ").slice(0, 70));

it("isolates a title, a channel or a file name from a record in bdi, so its direction never reorders the words around it", () => {
  const found = files.flatMap(([f, code]) => unisolated(code).map((tag) => `${f}: ${tag}`));
  expect(found).toEqual([]);
});

it("sees a record's title written straight into an element, and not one in bdi or Arroxy's own words", () => {
  expect(unisolated('<span className="x">{task.title}</span>')).toHaveLength(1);
  expect(unisolated("<li>{e?.channel}</li>")).toHaveLength(1);
  expect(unisolated("<bdi>{task.title}</bdi>")).toEqual([]);
  expect(unisolated("<DialogTitle>{asking.title}</DialogTitle>")).toEqual([]);
  expect(unisolated("<b>{text.title}</b>")).toEqual([]);
});
