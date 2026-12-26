// How the choices read, in the window's language: a value, and a layer's own
// name. Every place that shows a choice says it so.
import { codeKey } from "@arroxy/client/text";
import type { Profile } from "@/store";
import { useText } from "@/i18n";
import type { Key } from "@/view/choices";
import { arroxyName, profileName } from "@/view/profile";
import { bareWords, valueText } from "@/view/value";

/** One piece of a planned file name, as `plan` renders it. */
export type NamePiece = {
  readonly text: string;
  readonly field?: string | undefined;
  readonly state?: string | undefined;
};

/**
 * How a choice's value reads, in the window's language.  `bare` leaves out
 * what the core adds to a place, its folder, for a placeholder; `whole` says
 * each path in full, for a hint.
 */
export function useValueText() {
  const x = useText();
  return Object.assign((key: Key, v: unknown): string => valueText(x, key, v), {
    bare: (key: Key, v: unknown): string => valueText(bareWords(x), key, v),
    whole: (key: Key, v: unknown): string => {
      const { placeFolder, ownPath } = x.name;
      return valueText({ ...x, name: { placeFolder, homeShort: ownPath } }, key, v);
    },
  });
}

/**
 * A layer's name as a row's source line says it: the profile's own name
 * where one is given, else the catalog's word for the layer.
 */
export function useLayerName(profile?: Profile) {
  const x = useText();
  return (layer: string, source?: string) =>
    layer !== "profile" || profile === undefined
      ? x.t(codeKey("value", `LayerCode.${layer}`), { defaultValue: layer })
      : // A built-in's own values are named by Arroxy's name for it, whatever the user renamed it.
        ((source === "built_in" ? arroxyName(x.t, profile) : undefined) ??
        profileName(x.t, profile));
}
