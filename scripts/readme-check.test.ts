import { expect, it } from "vitest";
import { picturesBehind, readmeFaults } from "./readme-check.ts";

const english = `<img src="build/banners/en-0123456789.jpg" alt="">
<img src="docs/readme/a-dark.webp" alt="é">

[Deutsch](docs/readme/README.de.md) · [Install](#install) · [licence](LICENSE) · [site](https://arroxy.com)

## <a id="install"></a>Install

\`\`\`sh
echo "[not a link](nowhere)"
\`\`\`

## <a id="use"></a>[Use it](#use)
`;
// What `git hash-object` says of a file that holds `english`.
const BLOB = "bb5f457f97a018a99f0b03c784ead79fcd464cd0";
const german = `<!-- Translated from README.md at ${BLOB}. -->

<img src="../../build/banners/de-abcdef0123.jpg" alt="">
<img src="de/a-dark.webp" alt="é">

[English](../../README.md) · [Installieren](#install) · [Lizenz](../../LICENSE) · [Website](https://arroxy.com)

## <a id="install"></a>Installieren

## <a id="use"></a>[Benutzen](#use)
`;
const checkout = new Set([
  "LICENSE",
  "README.md",
  "build/banners/de-abcdef0123.jpg",
  "build/banners/en-0123456789.jpg",
  "docs/readme/README.de.md",
  "docs/readme/a-dark.webp",
  "docs/readme/de/a-dark.webp",
  "docs/readme/fr/a-dark.webp",
]);
const check = (en: string, de: string) =>
  readmeFaults({ "README.md": en, "docs/readme/README.de.md": de }, (f) => checkout.has(f));

it("a translation with README.md's links, pictures and anchors, made from today's, has no fault", () => {
  expect(check(english, german)).toEqual({ wrong: [], behind: [] });
});

it.each([
  ["a picture that isn't there", "de/a-dark", "de/b-dark", "no file docs/readme/de/b-dark.webp"],
  ["a file linked as from the root", "../../LICENSE", "LICENSE", "no file docs/readme/LICENSE"],
  ["an anchor the page lacks", "(#install)", "(#instal)", "no anchor #instal"],
  ["a link to another section", "(#install)", "(#use)", "lacks README.md's #install"],
  ["a section without its anchor", '<a id="use"></a>', "", 'lacks README.md\'s <a id="use">'],
  [
    "another language's picture",
    "de/a",
    "fr/a",
    "README.md has no such docs/readme/fr/a-dark.webp",
  ],
  ["an English picture", "de/a", "a", "shows the English docs/readme/a-dark.webp"],
  [
    "the English share card",
    "de-abcdef0123",
    "en-0123456789",
    "README.md has no such build/banners/en-0123456789.jpg",
  ],
  ["a web link lost", "(https://arroxy.com)", "", "lacks README.md's https://arroxy.com"],
  ["a web link mistyped", "arroxy.com", "arroxy.co", "README.md has no such https://arroxy.co"],
  ["no word of what it was made from", "Translated", "Made", "its first line names no README.md"],
])("refuses %s in a translation, naming it", (_, was, is, fault) => {
  expect(check(english, german.replace(was, is)).wrong).toContainEqual(
    expect.stringContaining(`docs/readme/README.de.md: ${fault}`),
  );
});

it("refuses a translation whose sections have each other's anchors", () => {
  const swapped = german
    .replace('id="install"', 'id="-"')
    .replace('id="use"', 'id="install"')
    .replace('id="-"', 'id="use"');
  expect(check(english, swapped).wrong).toEqual([
    "docs/readme/README.de.md: its pictures or anchors aren't in README.md's order",
  ]);
});

it("a translation README.md has left behind, by a word or by a section and a link, is named and not refused", () => {
  const behind = [`docs/readme/README.de.md: git diff ${BLOB} README.md`];
  expect(check(english.replace("Install\n", "Set up\n"), german)).toEqual({ wrong: [], behind });
  expect(check(`${english}\n## <a id="new"></a>[New](https://example.com)\n`, german)).toEqual({
    wrong: [],
    behind,
  });
});

it("a release refuses a picture of an older Arroxy, or of no known version, and not Windows' own window", () => {
  const files = {
    "README.md": `${english}<img src="docs/readme/win-smartscreen-more-info.png" alt="">`,
    "docs/readme/README.de.md": german,
  };
  const taken = {
    "build/banners/en-0123456789.jpg": "1.4.0",
    "build/banners/de-abcdef0123.jpg": "1.4.0",
    "docs/readme/a-dark.webp": "1.3.1",
  };
  expect(picturesBehind(files, taken, "1.4.0")).toEqual({
    "docs/readme/a-dark.webp": "of 1.3.1",
    "docs/readme/de/a-dark.webp": "of no known version",
  });
});
