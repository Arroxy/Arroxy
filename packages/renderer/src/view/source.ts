// The words for where a choice's value comes from: the layer's, and the
// sentence that says what the value replaces or why Automatic picked it.
import type { useText } from "../i18n";
import type { Below, Key } from "./choices";
import { valueText } from "./value";

type Text = ReturnType<typeof useText>;

/** The layer a value comes from, in a word or two: Automatic, Your defaults, Built in, else the layer's own name (a profile's). */
export const sourceWord = (x: Text, below: Below): string =>
  below.source === "automatic"
    ? x.t("choices.source.automatic")
    : below.source === "built_in"
      ? x.t("choices.source.builtIn")
      : below.layer === "defaults" || below.layer === "type_defaults"
        ? x.t("choices.source.defaults")
        : below.name;

/** Where a choice's value comes from, as a sentence: set in the layer edited (`isSet`) over `below`, else what `below` gives. */
export const sourceText = (x: Text, key: Key, isSet: boolean, below: Below | undefined): string => {
  if (below?.mixed) return x.t("choices.mixed");
  if (isSet)
    return !below || below.value === undefined
      ? x.t("choices.overridesAutomatic")
      : x.t("choices.overrides", {
          source: sourceWord(x, below),
          value: valueText(x, key, below.value),
        });
  if (!below || below.source === "automatic") {
    if (below?.pending) return x.t("choices.automaticPending");
    const why = below?.reason ? x.code("reason", below.reason) : undefined;
    return why ? x.t("choices.automaticWhy", { why }) : x.t("choices.automatic");
  }
  return x.t(below.source === "built_in" ? "choices.builtInto" : "choices.from", {
    name: below.name,
  });
};
