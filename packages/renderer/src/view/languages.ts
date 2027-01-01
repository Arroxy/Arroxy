// The languages a language picker offers: every ISO 639-1 language the
// window can name through `Intl.DisplayNames`, the person's own and the
// link's first.

const iso6391 =
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(
    " ",
  );

/** One language a picker lists: its tag and its name in the window's language. */
export type LanguageOption = { readonly tag: string; readonly name: string };

/** `s` as a search compares it: accents and case aside. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const primary = (tag: string) => tag.split("-")[0]!.toLowerCase();

/**
 * The picker's list for a search: the languages the person reads (`yours`),
 * then the window's own, then the link's
 * (`site`, in the order its tracks have them), then the languages already
 * picked that aren't among those, then every other language by name. `name`
 * gives a language's name, undefined where the window has none (a browser's
 * smaller ICU has none for some, and none for a rare one a link carries,
 * such as `mfe`). The first ones always stay, one with no name in the words
 * `unnamed` gives it; of the others, one with no name is left out. A
 * language under a name already listed (CLDR names Twi as Akan) adds its
 * tag, "Akan (tw)", so no two rows read the same. `query` keeps those whose
 * name or tag contains it, ignoring case and accents.
 */
export const languageOptions = (
  name: (tag: string) => string | undefined,
  o: {
    /** The languages the person reads, before all others. */
    readonly yours?: ReadonlyArray<string>;
    /** The window's language, which names and orders them. */
    readonly own: string;
    readonly site: ReadonlyArray<string>;
    readonly picked: ReadonlyArray<string>;
    readonly query: string;
    /** The words for a language the window has no name for. */
    readonly unnamed: (tag: string) => string;
  },
): ReadonlyArray<LanguageOption> => {
  const first = [...(o.yours ?? []), primary(o.own), ...o.site, ...o.picked];
  const rest = iso6391.flatMap((tag) => {
    const n = name(tag);
    return n === undefined ? [] : [{ tag, name: n }];
  });
  const kept = new Set(first);
  const named = new Set<string>();
  const listed = [
    ...[...kept].map((tag) => ({ tag, name: name(tag) ?? o.unnamed(tag) })),
    ...rest.filter((l) => !kept.has(l.tag)).toSorted((a, b) => a.name.localeCompare(b.name, o.own)),
  ].map((l) => {
    const twin = named.has(l.name);
    named.add(l.name);
    return twin ? { ...l, name: `${l.name} (${l.tag})` } : l;
  });
  const q = fold(o.query.trim());
  return listed.filter(
    (l) => q === "" || fold(l.name).includes(q) || l.tag.toLowerCase().includes(q),
  );
};
