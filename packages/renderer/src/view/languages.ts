// The languages a language picker offers: every ISO 639-1 language the
// window can name through `Intl.DisplayNames`, the person's own and the
// link's first.

const iso6391 =
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(
    " ",
  );

/** One language a picker lists: its tag and its name in the window's language. */
export type LanguageOption = { readonly tag: string; readonly name: string };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const primary = (tag: string) => tag.split("-")[0]!.toLowerCase();

/**
 * The picker's list for a search: the person's own language, then the link's
 * (`site`, in the order its tracks have them), then the languages already
 * picked that aren't among those, then every other language by name; a
 * tag alone that `name` can't word reads as itself. `query` keeps those whose
 * name or tag contains it, ignoring case and accents.
 */
export const languageOptions = (
  name: (tag: string) => string,
  o: {
    /** The window's language, which names and orders them. */
    readonly own: string;
    readonly site: ReadonlyArray<string>;
    readonly picked: ReadonlyArray<string>;
    readonly query: string;
  },
): ReadonlyArray<LanguageOption> => {
  const first = [primary(o.own), ...o.site, ...o.picked];
  const order = [
    ...new Set([...first, ...iso6391.toSorted((a, b) => name(a).localeCompare(name(b), o.own))]),
  ];
  const q = fold(o.query.trim());
  return order
    .map((tag) => ({ tag, name: name(tag) }))
    .filter((l) => q === "" || fold(l.name).includes(q) || l.tag.toLowerCase().includes(q));
};
