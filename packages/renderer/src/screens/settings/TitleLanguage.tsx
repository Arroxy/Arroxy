import { knownLanguage } from "@arroxy/client/names";
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import { useText } from "@/i18n";

type Item = {
  readonly code: string | undefined;
  readonly label: string;
  /** Its name in its own language, which a search finds it by too. */
  readonly own?: string | undefined;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// The language, script and region a code stands for, so that YouTube's `pt`
// and the window's `pt-BR` are one.
const whole = (code: string) => new Intl.Locale(code).maximize().toString();

/**
 * The languages `codes`, as the title language's box lists them: `unset`
 * first, which stands for no language, then the window's own language, then
 * the others by name.
 */
export const titleLanguages = (
  lang: string,
  codes: ReadonlyArray<string>,
  nameOf: (code: string) => string,
  unset: string,
): ReadonlyArray<Item> => {
  const mine = whole(lang);
  const named = codes
    .map((code) => ({ code, label: nameOf(code), own: knownLanguage(code)(code) }))
    .toSorted(
      (a, b) =>
        Number(whole(b.code) === mine) - Number(whole(a.code) === mine) ||
        a.label.localeCompare(b.label, lang),
    );
  return [{ code: undefined, label: unset }, ...named];
};

/** The box that picks the language of titles, from the codes the core takes (`codes`). */
export function TitleLanguage({
  value,
  codes,
  unset,
  name,
  disabled,
  set,
}: {
  value: string | undefined;
  codes: ReadonlyArray<string>;
  /** What no language picked means, in words. */
  unset: string;
  name: string;
  disabled: boolean;
  set: (code: string | undefined) => void;
}) {
  const x = useText();
  const items = titleLanguages(x.lang, codes, x.name.language, unset);
  // One a newer core set is still shown, by its name.
  const picked = items.find((i) => i.code === value) ?? {
    code: value,
    label: x.name.language(value!),
  };
  return (
    <Combobox
      items={items}
      value={picked}
      onValueChange={(i: Item | null) => i !== null && set(i.code)}
      isItemEqualToValue={(a: Item, b: Item) => a.code === b.code}
      filter={(i: Item, query: string) => {
        const q = fold(query.trim());
        return fold(i.label).includes(q) || (i.own !== undefined && fold(i.own).includes(q));
      }}
      disabled={disabled}
    >
      <ComboboxTrigger aria-label={name} className="w-52">
        <ComboboxValue />
      </ComboboxTrigger>
      <ComboboxContent
        search={x.t("choices.languages.search")}
        empty={x.t("choices.languages.noMatch")}
      >
        {(i: Item) => (
          <ComboboxItem key={i.code ?? ""} value={i}>
            {i.label}
          </ComboboxItem>
        )}
      </ComboboxContent>
    </Combobox>
  );
}
