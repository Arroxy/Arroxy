import { describe, expect, it } from "@effect/vitest";
import { parseTemplate } from "@arroxy/contract/values";
import {
  chapterName,
  fit,
  type Fitted,
  type FitTo,
  type Segment,
  SUFFIX_ROOM,
  titleOnly,
} from "../src/names.ts";
import { renderName } from "../src/planner.ts";

const to: FitTo = { folder: "/media/Music", platform: "linux" };
const fitted = (
  template: string,
  fields: Parameters<typeof renderName>[1],
  more: Partial<FitTo> = {},
) => fit(renderName(template, fields), { ...to, ...more });
const pathOf = (f: ReturnType<typeof fit>) =>
  f._tag === "fits" ? [...f.dirs, f.stem].join("/") : f._tag;
const bytes = (s: string) => Buffer.byteLength(s);
// The name as fitted, failing the test when even the shortest can't fit.
const fits = (f: Fitted) => {
  if (f._tag !== "fits") throw new Error(`expected a name that fits, got ${f._tag}`);
  return f;
};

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

describe("rendering", () => {
  it("marks each field present, missing, or unknown without an offer", () => {
    expect(renderName("{track:02} {title}", { title: "One", track: 3 })).toEqual([
      { text: "03", field: "track", state: "present" },
      { text: " " },
      { text: "One", field: "title", state: "present" },
    ]);
    expect(renderName("{season|year} {title}", { year: 2024 })[0]).toMatchObject({
      field: "year",
      text: "2024",
    });
    expect(renderName("{title} [{id}]", {})[2]).toMatchObject({ field: "id", state: "missing" });
    expect(renderName("{title}", undefined)[0]).toMatchObject({ state: "unknown" });
  });

  it("collapses a missing field's separators, drops empty brackets and empty levels", () => {
    expect(pathOf(fitted("{title} [{id}]", { title: "One" }))).toBe("One");
    expect(pathOf(fitted("{date} {title}", { title: "One" }))).toBe("One");
    expect(
      pathOf(
        fitted("{show}/Season {season|year}/{show} - {episode|date} - {title}", {
          show: "Show",
          title: "Pilot",
        }),
      ),
    ).toBe("Show/Show - Pilot");
    expect(pathOf(fitted("{artist}/{album}/{track:02} {title}", { title: "T", track: 7 }))).toBe(
      "07 T",
    );
    expect(pathOf(fitted("{{x}} {title} ({year})", { title: "Film" }))).toBe("{x} Film");
    // A field's own brackets stay, empty or not; only the template's go.
    expect(pathOf(fitted("{title} [{id}]", { title: "Live [] (?)" }))).toBe("Live [] (_)");
    expect(pathOf(fitted("{title} [{id}]", { title: "T ()" }))).toBe("T ()");
  });

  it("keeps a field's slash out of the folders", () => {
    expect(pathOf(fitted("{artist}/{title}", { artist: "AC/DC", title: "T" }))).toBe("AC_DC/T");
  });
});

describe("fitting", () => {
  const limitOf = (stem: string) => bytes(stem) <= 255 - SUFFIX_ROOM && stem.length <= 223;

  it.each([
    ["Cyrillic", "Ж"],
    ["CJK", "日"],
    ["emoji", "👩‍👩‍👧‍👦"],
  ])("fits a long %s title to the stem's room, cutting whole characters", (_, c) => {
    const f = fits(fitted("{title} [{id}]", { title: c.repeat(300), id: "abc" }));
    expect(limitOf(f.stem)).toBe(true);
    expect(f.shortened).toBe(true);
    // Only whole graphemes before the id.
    expect(f.stem.replace(" [abc]", "").replaceAll(c, "")).toBe("");
    expect(f.stem.endsWith("[abc]")).toBe(true);
  });

  it("shortens optional fields first, longest first, then the title down to 40, never the id", () => {
    const f = fits(
      fitted("{uploader} - {album} - {title} [{id}]", {
        uploader: "u".repeat(150),
        album: "a".repeat(60),
        title: "t".repeat(100),
        id: "i".repeat(20),
      }),
    );
    expect(f.stem).toMatch(/ - t{100} \[i{20}\]$/);
    const [u = "", a = ""] = f.stem.split(" - ");
    expect(u.length).toBe(a.length); // the longest shortened until they even out
    // The title only as far as the name must shorten.
    const tight = fitted("{title} [{id}]", { title: "t".repeat(300), id: "i".repeat(170) });
    expect(tight._tag === "fits" && tight.stem).toBe(`${"t".repeat(50)} [${"i".repeat(170)}]`);
  });

  it("fits a 20,000-character title", () => {
    const f = fitted("{title} [{id}]", { title: "t".repeat(20_000), id: "abc" });
    expect(f._tag === "fits" && f.stem).toBe(`${"t".repeat(255 - SUFFIX_ROOM - 6)} [abc]`);
  });

  // Old Arroxy's minimums: the file level first, its optional fields down to
  // 12 characters, then its title down to 40; then the folders' optional
  // fields down to 12.  Numbers, dates and the id are never cut.
  it("shortens the file level to its minimums before any folder", () => {
    const fields = {
      uploader: "u".repeat(200),
      album: "a".repeat(100),
      title: "t".repeat(200),
      id: "i".repeat(10),
      track: 7,
    };
    const template = "{uploader}/{track:02} {album} - {title} [{id}]";
    // macOS: 1023 bytes, 32 of them kept for suffixes.
    const under = (n: number) => ({ folder: `/${"d".repeat(n - 1)}`, platform: "darwin" as const });
    const parts = (r: Fitted) => {
      const f = fits(r);
      const [, track, album, title, id] = /^(\d+) (a*) - (t*) \[(i*)\]$/.exec(f.stem)!;
      return { uploader: f.dirs[0]!.length, track, album: album!.length, title: title!.length, id };
    };
    // 600 + 1 + 200 + 1 + 319 = 1121, 130 too many: the album to 12, then the title.
    expect(parts(fitted(template, fields, under(600)))).toEqual({
      uploader: 200,
      track: "07",
      album: 12,
      title: 158,
      id: "i".repeat(10),
    });
    // The file level at its minimums isn't enough: then the uploader.
    expect(parts(fitted(template, fields, under(800)))).toEqual({
      uploader: 118,
      track: "07",
      album: 12,
      title: 40,
      id: "i".repeat(10),
    });
    // Every field at its minimum still too long.
    expect(fitted(template, fields, under(920))._tag).toBe("too_long");
  });

  // Last of all, a folder's title shortens down to 40, as Films and Manga
  // name a folder by the title.
  it("fits a long CJK film title in its folder too", () => {
    const f = fits(
      fitted("{title} ({year})/{title} ({year})", { title: "日".repeat(120), year: 2024 }),
    );
    const [folder = ""] = f.dirs;
    expect(bytes(folder)).toBeLessThanOrEqual(255);
    expect(folder).toMatch(/^日+ \(2024\)$/);
    expect(f.stem).toMatch(/^日+ \(2024\)$/);
    expect(bytes(f.stem)).toBeLessThanOrEqual(255 - SUFFIX_ROOM);
  });

  it("never takes a title below 40, a number, a date or a field to nothing", () => {
    expect(fitted("{title} [{id}]", { title: "t".repeat(300), id: "i".repeat(190) })._tag).toBe(
      "too_long",
    );
    const f = fitted("{date} {album} {title}", {
      date: "2024-01-02",
      album: "ab",
      title: "t".repeat(300),
    });
    expect(f._tag === "fits" && f.stem).toBe(`2024-01-02 ab ${"t".repeat(223 - 14)}`);
  });

  it.each([
    ["a ZWJ family", "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}"],
    ["a combining sequence", "q\u0323\u0307"],
  ])("never cuts %s apart", (_, cluster) => {
    const f = fits(fitted("{title} [{id}]", { title: `x${cluster.repeat(200)}`, id: "abc" }));
    expect(bytes(f.stem)).toBeLessThanOrEqual(255 - SUFFIX_ROOM);
    expect(f.stem.slice(1).replace(" [abc]", "").replaceAll(cluster, "")).toBe("");
  });

  it("keeps to a volume's learned limit", () => {
    const f = fitted("{title}", { title: "x".repeat(200) }, { nameLimit: 143 });
    expect(f._tag === "fits" && bytes(f.stem)).toBe(143 - SUFFIX_ROOM);
  });

  it("fits Windows' whole path, keeping room in the work folder", () => {
    const folder = `C:\\${"d".repeat(150)}`;
    const f = fits(
      fit(
        renderName("{uploader}/{title} [{id}]", {
          uploader: "u".repeat(80),
          title: "t".repeat(80),
          id: "abc",
        }),
        {
          folder,
          platform: "win32",
        },
      ),
    );
    expect([folder, ...f.dirs, f.stem].join("\\").length + SUFFIX_ROOM).toBeLessThanOrEqual(259);
    expect(f.stem).toContain("[abc]");
    expect(
      fit(renderName("{title} [{id}]", { title: "t", id: "abc" }), {
        folder,
        platform: "win32",
        work: `${folder}\\.arroxy-${"w".repeat(80)}`,
      })._tag,
    ).toBe("too_long");
  });

  // A split's chapter files sit one folder below the stem, named
  // `NN - title.ext`, which the whole path must also hold.
  it("keeps room below a stem that is a split's folder, on Windows' whole path", () => {
    const folder = `C:\\${"d".repeat(135)}`;
    const segments = renderName("{title} [{id}]", { title: "t".repeat(60), id: "abc" });
    const whole = fits(fit(segments, { folder, platform: "win32" }));
    const split = fits(fit(segments, { folder, platform: "win32", split: true }));
    // The stem shortened so a chapter's `/01 - ` and a short title still fit.
    expect(split.stem.length).toBeLessThan(whole.stem.length);
    expect(
      [folder, split.stem, `01 - ${"c".repeat(24)}.opus`].join("\\").length,
    ).toBeLessThanOrEqual(259);
    // Where even the least stem leaves no room for them, it is too long.
    expect(
      fit(renderName("{title} [{id}]", { title: "t", id: "abc" }), {
        folder: `C:\\${"d".repeat(215)}`,
        platform: "win32",
        split: true,
      })._tag,
    ).toBe("too_long");
  });

  it("answers too long when even the shortest name can't fit", () => {
    const segments: ReadonlyArray<Segment> = renderName("{title} [{id}]", {
      title: "t".repeat(100),
      id: "abc",
    });
    expect(fit(segments, { folder: `/${"d".repeat(1000)}`, platform: "darwin" })._tag).toBe(
      "too_long",
    );
  });

  // Bug: a cut name could end in a dot, and a Windows device name before
  // the first dot slipped through; on folders as on files.
  it("cuts before trimming and checks devices before the first dot, in every level", () => {
    const f = fitted("{uploader}/{title}", { uploader: "aux.Channel", title: "nul. x" });
    expect(pathOf(f)).toBe("_aux.Channel/_nul. x");
    const g = fitted("{title}", { title: `${"a".repeat(222)}.${"b".repeat(9)}` });
    expect(pathOf(g)).toBe("a".repeat(222));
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
  // What a minimum counts: UTF-16 units, or bytes on a volume whose
  // learned limit counts bytes.
  const floorUnit = (to: FitTo) => (to.nameLimit === undefined ? (s: string) => s.length : bytes);
  const report = (bad: ReadonlyArray<string>) => bad.slice(0, 10);

  // Any template, any fields: every name that fits is one Windows, macOS
  // and Linux all hold, within each limit, made of whole characters.
  it("fits only names every OS holds, within every limit, NFC and of whole characters, and fits them again unchanged", () => {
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
      // fallbacks', and the device mark.
      const allowed = new Set([
        ...Object.values(fields).flatMap((v) => graphemes(cleaned(String(v)))),
        ...graphemes(template),
        ..."0123456789untitled_",
      ]);
      for (const c of comps) {
        if (c === "") why("an empty component");
        if ([...c].some(forbidden)) why(`a character no file name holds in ${JSON.stringify(c)}`);
        if (/^[. ]|[. ]$/.test(c)) why(`${JSON.stringify(c)} starts or ends with a dot or a space`);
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

  // Bug: on eCryptfs, a CJK title's 40-character floor took 120 of the
  // stem's 111 bytes, so the download failed `path_too_long`.
  // The whole rule for a name of one field: the title, NFC, each character
  // no file name holds made `_`, separators trimmed at both ends, cut to the
  // longest run of whole graphemes that fits the stem's room and the whole
  // path, never below 40 characters (bytes on a volume with a learned
  // limit); too long when even that can't fit; untouched when it fits
  // whole.
  it("cuts a title to the longest whole-grapheme prefix that fits, and no further", () => {
    const sep = /^[ \-_.,]+|[ \-_.,]+$/g;
    const noDevice = (r: Rng) => {
      const a = atom(r);
      return devices.includes(a) ? one(r, plain) : a;
    };
    const bad: Array<string> = [];
    const outcomes = new Set<string>();
    for (const seed of seeds) {
      const r = rng(seed);
      // A device name is the one thing that prefixes a mark: kept out of
      // this model, and checked above.
      const title = text(r, noDevice);
      const to = target(r);
      const room = limitOf(to) - SUFFIX_ROOM;
      const g = graphemes(cleaned(title));
      const at = (k: number) => g.slice(0, k).join("").replace(sep, "") || "untitled";
      const ok = (k: number) => {
        const s = at(k);
        return (
          bytes(s) <= room &&
          s.length <= 255 - SUFFIX_ROOM &&
          pathFits(`${to.folder}/${s}`, to.platform)
        );
      };
      // The floor: 40 of the volume's units in whole graphemes, at least one.
      const unit = floorUnit(to);
      let floor = 0;
      for (let u = 0; floor < g.length && u + unit(g[floor]!) <= 40; floor++) u += unit(g[floor]!);
      floor = Math.min(g.length, Math.max(1, floor));
      let best = -1;
      for (let k = g.length; k >= floor; k--)
        if (ok(k)) {
          best = k;
          break;
        }
      const expected =
        best < 0
          ? { _tag: "too_long" }
          : { _tag: "fits", dirs: [], stem: at(best), shortened: best < g.length };
      outcomes.add(best < 0 ? "too_long" : best < g.length ? "cut" : "whole");
      const f = fit(renderName("{title}", { title }), to);
      if (JSON.stringify(f) !== JSON.stringify(expected))
        bad.push(
          `seed ${seed}: ${JSON.stringify(title)} gave ${JSON.stringify(f)}, expected ${JSON.stringify(expected)}`,
        );
    }
    expect(report(bad)).toEqual([]);
    // The seeds reach every outcome.
    expect([...outcomes].sort()).toEqual(["cut", "too_long", "whole"]);
  });

  // The order: a component too long on its own shortens first; then, for
  // the whole path, the file level's optional fields down to 12 characters,
  // its title down to 40, and only then the folder's fields.  The id and
  // the numbers never shorten, a field keeps whole graphemes from its
  // start, and a name is too long exactly when it is with every field at
  // its minimum.
  it("shortens the file level before the folder, keeps each field's start, and never cuts the id", () => {
    const letters = ["x", "Ж", "日", "😀", "é", "q\u0323\u0307", "👍🏽", "🇺🇦", tricky[4]!];
    const word = (r: Rng, max: number) =>
      Array.from({ length: int(r, 1, max) }, () => one(r, letters)).join("");
    const atFloor = (s: string, most: number, unit: (s: string) => number) => {
      const g = graphemes(s);
      let n = 0;
      for (let u = 0; n < g.length && u + unit(g[n]!) <= most; n++) u += unit(g[n]!);
      return g.slice(0, Math.min(g.length, Math.max(1, n))).join("");
    };
    // The longest start of `s` in whole graphemes within a component's limit.
    const capped = (s: string, maxBytes: number, maxUnits: number) => {
      let out = "";
      for (const g of graphemes(s)) {
        if (bytes(out + g) > maxBytes || (out + g).length > maxUnits) break;
        out += g;
      }
      return out;
    };
    const template = "{uploader}/{track:02} {album} - {title} [{id}]";
    const bad: Array<string> = [];
    const outcomes = new Set<string>();
    for (const seed of seeds) {
      const r = rng(seed);
      const fields = {
        uploader: word(r, 200),
        album: word(r, 120),
        title: word(r, 200),
        id: Array.from({ length: int(r, 1, 40) }, () => one(r, [..."abc019"])).join(""),
        track: int(r, 0, 99),
      };
      const to = target(r);
      const f = fit(renderName(template, fields), to);
      const floors = {
        ...fields,
        uploader: atFloor(fields.uploader, 12, floorUnit(to)),
        album: atFloor(fields.album, 12, floorUnit(to)),
        title: atFloor(fields.title, 40, floorUnit(to)),
      };
      const least = fit(renderName(template, floors), to);
      const why = (s: string) => bad.push(`seed ${seed}: ${s}`);
      if (f._tag !== least._tag)
        why(`${f._tag}, but with every field at its minimum ${least._tag}`);
      if (f._tag !== "fits") {
        outcomes.add("too_long");
        continue;
      }
      const m = /^(\d+) (.*) - (.*) \[(.*)\]$/su.exec(f.stem);
      const got = { uploader: f.dirs[0] ?? "", album: m?.[2] ?? "", title: m?.[3] ?? "" };
      if (m === null || f.dirs.length !== 1) {
        why(`unexpected shape ${JSON.stringify(f)}`);
        continue;
      }
      if (m[1] !== String(fields.track).padStart(2, "0") || m[4] !== fields.id)
        why(`the track or the id changed: ${JSON.stringify(f.stem)}`);
      const cut = { uploader: false, album: false, title: false };
      for (const k of ["uploader", "album", "title"] as const) {
        const g = graphemes(fields[k]);
        const kept = graphemes(got[k]);
        if (kept.some((x, i) => x !== g[i]) || kept.length > g.length)
          why(`${k} isn't a start of its own text in whole graphemes: ${JSON.stringify(got[k])}`);
        if (got[k].length < floors[k].length)
          why(`${k} is below its minimum: ${JSON.stringify(got[k])}`);
        cut[k] = kept.length < g.length;
      }
      if (f.shortened !== (cut.uploader || cut.album || cut.title))
        why(`shortened is ${f.shortened}, but cut ${JSON.stringify(cut)}`);
      if (cut.title && got.album !== floors.album)
        why("the title shortened before the album reached its minimum");
      // Beyond what the folder's own limit takes, only once the file
      // level is at its minimums.
      const own = capped(fields.uploader, limitOf(to), 255);
      // A folder too long on its own is cut to its own limit, and when that
      // and the whole file name fit the path, no file-level field is cut.
      const whole = `${String(fields.track).padStart(2, "0")} ${fields.album} - ${fields.title} [${fields.id}]`;
      if (
        own.length < fields.uploader.length &&
        bytes(whole) <= limitOf(to) - SUFFIX_ROOM &&
        whole.length <= 255 - SUFFIX_ROOM &&
        pathFits(`${to.folder}/${own}/${whole}`, to.platform)
      ) {
        outcomes.add("folder alone");
        if (got.uploader !== own || cut.album || cut.title)
          why(
            `the folder alone was too long, yet gave ${JSON.stringify([got.uploader.length, cut])}`,
          );
      }
      if (
        got.uploader.length < own.length &&
        (got.album !== floors.album || got.title !== floors.title)
      )
        why("the folder shortened for the path before the file level reached its minimums");
      outcomes.add(
        got.uploader.length < own.length
          ? "folder"
          : cut.title
            ? "title"
            : cut.album
              ? "album"
              : "whole",
      );
    }
    expect(report(bad)).toEqual([]);
    // The seeds reach every phase.
    expect([...outcomes].sort()).toEqual([
      "album",
      "folder",
      "folder alone",
      "title",
      "too_long",
      "whole",
    ]);
  });
});

describe("a chapter's file name", () => {
  it("numbers it to the width of the last chapter, two digits at least, then its title made safe as a title field is, its ends trimmed", () => {
    expect(chapterName({ number: 1, of: 4, title: "Intro" }, ".mp4", 255)).toBe("01 - Intro.mp4");
    expect(chapterName({ number: 7, of: 120, title: "A/B: c?" }, ".opus", 255)).toBe(
      "007 - A_B_ c.opus",
    );
  });

  it("cuts a long title to fit the name limit, and is the number alone without a title", () => {
    const name = chapterName({ number: 2, of: 9, title: "é".repeat(200) }, ".mkv", 100);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(100);
    expect(name).toMatch(/^02 - é+\.mkv$/);
    expect(chapterName({ number: 2, of: 9, title: "" }, ".mkv", 255)).toBe("02.mkv");
    expect(chapterName({ number: 2, of: 9, title: " - " }, ".mkv", 255)).toBe("02.mkv");
  });
});
