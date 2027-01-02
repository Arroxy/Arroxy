import { describe, expect, it } from "@effect/vitest";
import { parseTemplate } from "@arroxy/contract/values";
import { fit, type FitTo, givenName, SUFFIX_ROOM, titleOnly, typedName } from "../src/names.ts";
import { renderName } from "../src/planner.ts";

const bytes = (s: string) => Buffer.byteLength(s);

describe("templates", () => {
  it.each([
    ["{title} [{id}]", true],
    ["{artist}/{album}/{track:02} {title}", true],
    ["{show}/Season {season|year}/{show} - {episode|date} - {title}", true],
    ["{{literal}} {title}", true],
    ["{titel}", false], // an unknown field
    ["{title", false], // an unmatched brace
    ["{title}}", false],
    ["a|b {title}", false], // `|` is special only in braces, and no name holds it
    ["{title}: {id}", false],
    ["{uploader}", false], // the file name names neither the title nor the id
    ["{uploader|title}", false], // the uploader whenever there is one
    ["{title|uploader}", true],
    ["{id|title}", true],
    ["{title}/{uploader}", false],
    ["/{title}", false],
    ["{uploader}//{title}", false],
    ["../{title}", false],
    ["{track:2} {title}", false],
  ])("%s parses: %s", (t, ok) => {
    expect(parseTemplate(t)._tag).toBe(ok ? "ok" : "invalid");
  });
});

it("never lets a name turn its text around, which would show another ending, nor leaves two spaces where such a mark was", () => {
  const text = "\u200fmy \u061c holiday\u202egpj\u2067";
  const name = [{ text, field: "title", state: "present" }] as const;
  expect(fit(name, { folder: "/d", platform: "linux" })).toMatchObject({ stem: "my holidaygpj" });
});

it("fits a video whose title and id are both its long file name, apart from another whose name ends otherwise, and cuts an id only where the title can't give enough", () => {
  // As Wikimedia Commons names a video: the title is the file's name, and
  // the id is that name again.
  const stemFor = (file: string, id = `${file}.webm`) => {
    const name = renderName("{title} [{id}]", { title: file, id });
    const f = fit(name, { folder: "/home/me/Videos", platform: "linux" });
    if (f._tag !== "fits") throw new Error(f._tag);
    return f.stem;
  };
  const talk = "Відкрита лекція про історію українського кіно та його відновлення у Києві ";
  const [first, second] = [stemFor(`${talk}частина 1`), stemFor(`${talk}частина 2`)];
  for (const stem of [first, second]) {
    expect(bytes(stem)).toBeLessThanOrEqual(255 - SUFFIX_ROOM);
    expect(stem).toMatch(/^Відкрита лекція про історію українського.* \[Відкрита лек.*\]$/);
  }
  expect(first).not.toBe(second);
  const id = "Відкрита_лекція_про_історію_українського_кіно";
  expect(stemFor(talk.repeat(2), id)).toContain(` [${id}]`);
});

describe("a typed name", () => {
  it.each([
    ["Grandma's birthday", { text: "Grandma's birthday", cleaned: false }],
    // The file has its own ending, whichever a person writes.
    ["Talk.mp4", { text: "Talk", cleaned: false }],
    ["Dr. Strange 1.5", { text: "Dr. Strange 1.5", cleaned: false }],
    // A link's own file's, whatever its case.
    ["harbor.ISO", { text: "harbor", cleaned: false }, "iso"],
    ["maps.tar.gz", { text: "maps", cleaned: false }, "tar.gz"],
    ["Invoice.url.download", { text: "Invoice", cleaned: false }, "URL"],
    ["Version 2.iso", { text: "Version 2.iso", cleaned: false }, "exe"],
    // Nothing left: the pattern's name.
    ["...", undefined],
  ] as ReadonlyArray<[string, object | undefined, string?]>)("%j gives %j", (typed, gives, own) => {
    expect(typedName(typed, own)).toEqual(gives);
  });
});

// The promises above, over random names: titles of any script, emoji,
// combining marks, characters no file name holds, device names, separators,
// empty and very long fields, on each platform and volume limit.  Each
// expected answer comes from the rule as the module states it; where a
// check fits a second name, the rule says what the two answers share.
// Each failure names its seed.
describe("fitting, by property", () => {
  // mulberry32: a small seeded generator, so a failure replays from its seed.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  type Rng = () => number;
  const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const one = <A>(r: Rng, xs: ReadonlyArray<A>) => xs[Math.floor(r() * xs.length)]!;
  const seeds = Array.from({ length: 400 }, (_, i) => i + 1);

  // Whole user-perceived characters, each written as text holds it.
  const plain = ["a", "Z", "q", "7", "Ж", "ы", "日", "語", "é", "😀"];
  const tricky = [
    "e\u0301", // é decomposed: NFC makes it one code point
    "q\u0323\u0307", // a base and two marks no code point precomposes
    "\u1100\u1161\u11a8", // Hangul jamo NFC composes into 각
    "👍🏽", // a skin-tone modifier
    "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}", // a ZWJ family, 25 bytes
    "🇺🇦", // a flag: two regional indicators
    "\u0915\u094D\u0937", // क्ष: a Devanagari conjunct
  ];
  const seps = [" ", "-", "_", ".", ","];
  const reserved = ["<", ">", ":", '"', "/", "\\", "|", "?", "*", "\u0001", "\u001f", "\u007f"];
  const devices = ["con", "NUL", "aux", "Prn", "com1", "LPT9", "com¹", "conin$"];
  const brackets = ["(", ")", "[", "]"];
  const atom = (r: Rng) => {
    const x = r();
    return x < 0.4
      ? one(r, plain)
      : x < 0.6
        ? one(r, tricky)
        : x < 0.75
          ? one(r, seps)
          : x < 0.87
            ? one(r, reserved)
            : x < 0.95
              ? one(r, devices)
              : one(r, brackets);
  };
  const text = (r: Rng, gen: (r: Rng) => string = atom) => {
    const x = r();
    const n = x < 0.1 ? 0 : x < 0.4 ? int(r, 1, 6) : x < 0.75 ? int(r, 6, 80) : int(r, 80, 400);
    // Windows reserves a device name before the first dot, whatever follows.
    const lead =
      gen === atom && r() < 0.15 ? one(r, devices) + one(r, ["", ".", " .", ".txt "]) : "";
    return lead + Array.from({ length: n }, () => gen(r)).join("");
  };

  // Windows' rules, which a name follows on every OS (Microsoft's "Naming
  // Files, Paths, and Namespaces").
  const forbidden = (c: string) => c < " " || c === "\u007f" || '<>:"/\\|?*'.includes(c);
  const isDevice = (name: string) =>
    /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i.test(
      (name.split(".")[0] ?? "").trim(),
    );
  const graphemes = (s: string) =>
    Array.from(
      new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s),
      (g) => g.segment,
    );
  const cleaned = (s: string) =>
    [...s.normalize("NFC")].map((c) => (forbidden(c) ? "_" : c)).join("");
  // Whole paths: MAX_PATH on Windows counts UTF-16 units, PATH_MAX
  // elsewhere bytes; a name keeps 32 for suffixes.
  const pathFits = (p: string, platform: NodeJS.Platform) =>
    platform === "win32"
      ? p.length + SUFFIX_ROOM <= 259
      : bytes(p) + SUFFIX_ROOM <= (platform === "darwin" ? 1023 : 4095);

  const target = (r: Rng): FitTo => {
    const platform = one(r, ["linux", "darwin", "win32"] as const);
    const depth =
      platform === "win32" ? int(r, 1, 200) : int(r, 1, platform === "darwin" ? 900 : 1200);
    const x = r();
    // A learned limit is a real file system's, such as eCryptfs' 143.
    const nameLimit = x < 0.6 ? undefined : int(r, 100, 254);
    return {
      folder: platform === "win32" ? `C:\\${"d".repeat(depth)}` : `/${"d".repeat(depth)}`,
      platform,
      ...(nameLimit === undefined ? {} : { nameLimit }),
    };
  };
  const limitOf = (to: FitTo) => Math.min(255, to.nameLimit ?? 255);
  const report = (bad: ReadonlyArray<string>) => bad.slice(0, 10);

  // Any template, any fields: every name that fits is one Windows, macOS
  // and Linux all hold, within each limit, made of whole characters.
  it("fits only names every OS holds, within every limit, NFC and of whole characters, with no two spaces in a row the template didn't write, and fits them again unchanged", () => {
    const templates = [
      "{title}",
      "{title} [{id}]",
      "{uploader}/{title} [{id}]",
      "{artist}/{album}/{track:02} {title}",
      "{show}/Season {season|year}/{show} - {episode|date} - {title}",
      "{title} ({year})/{title} ({year})",
      "{uploader}/{date} {album} - {title} [{id}]",
    ];
    const bad: Array<string> = [];
    let fitted = 0;
    for (const seed of seeds) {
      const r = rng(seed);
      const template = one(r, templates);
      const strings = ["title", "uploader", "artist", "album", "show", "id"] as const;
      const fields: { [k: string]: string | number } = {};
      for (const k of strings) if (r() < 0.8) fields[k] = text(r);
      for (const k of ["track", "season", "episode", "year"])
        if (r() < 0.7) fields[k] = int(r, 0, 2100);
      if (r() < 0.7) fields["date"] = "2024-01-02";
      const to = target(r);
      const f = fit(renderName(template, fields), to);
      if (f._tag !== "fits") continue;
      fitted++;
      const why = (s: string) => bad.push(`seed ${seed}: ${s}`);
      const limit = limitOf(to);
      const comps = [...f.dirs, f.stem];
      // The graphemes a name may hold: the fields', the template's, the
      // fallbacks', the device mark, and a cut id's tail's.
      const allowed = new Set([
        ...Object.values(fields).flatMap((v) => graphemes(cleaned(String(v)))),
        ...graphemes(template),
        ..."0123456789untitled_~abcdef",
      ]);
      for (const c of comps) {
        if (c === "") why("an empty component");
        if ([...c].some(forbidden)) why(`a character no file name holds in ${JSON.stringify(c)}`);
        if (/^[. ]|[. ]$/.test(c)) why(`${JSON.stringify(c)} starts or ends with a dot or a space`);
        // No template here writes two spaces in a row.
        if (c.includes("  ")) why(`${JSON.stringify(c)} holds two spaces in a row`);
        if (isDevice(c)) why(`${JSON.stringify(c)} names a Windows device`);
        const torn = graphemes(c).find((g) => !allowed.has(g));
        if (torn !== undefined)
          why(`${JSON.stringify(torn)} in ${JSON.stringify(c)} is a torn character`);
        if (c.normalize("NFC") !== c) why(`${JSON.stringify(c)} isn't NFC`);
      }
      for (const d of f.dirs)
        if (bytes(d) > limit || d.length > 255) why(`the folder ${JSON.stringify(d)} is too long`);
      if (bytes(f.stem) > limit - SUFFIX_ROOM || f.stem.length > 255 - SUFFIX_ROOM)
        why(`the stem ${JSON.stringify(f.stem)} leaves no room for suffixes`);
      if (!pathFits([to.folder, ...comps].join("/"), to.platform))
        why("the whole path is too long");
      // A name that fits is fitted again unchanged, as a delivery's
      // fallback to its plain stem does.
      const again = fit(titleOnly(f.stem), { ...to, folder: [to.folder, ...f.dirs].join("/") });
      if (again._tag !== "fits" || again.stem !== f.stem || again.shortened)
        why(`fitting ${JSON.stringify(f.stem)} again gave ${JSON.stringify(again)}`);
    }
    expect(report(bad)).toEqual([]);
    expect(fitted).toBeGreaterThan(seeds.length / 2);
  });
});

it("a stranger's long name is cut without leaving an ending that makes a shortcut", () => {
  const name = givenName(`${"a".repeat(249)}.lnk and a long tail of words`);
  expect(name).toBe(`${"a".repeat(249)}_lnk`);
  expect(givenName("notes.txt")).toBe("notes.txt");
  // Nor as what a Mac knows of the file beside it.
  expect(givenName("._film.mkv")).toBe("_film.mkv");
  expect(givenName("..lnk")).toBe("_lnk");
  expect(givenName(".film.mkv")).toBe(".film.mkv");
});
