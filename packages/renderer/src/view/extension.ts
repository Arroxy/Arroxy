// Arroxy's browser extension on the core's computer, as the record of the
// setting `browser_extension` says it: which browsers can have it, and whether
// to point a person at it.  While no store has it the record says nothing, and
// no screen does.
import { type Setting, type SignIn, useStore } from "@/store";

export type ExtensionHere = NonNullable<Setting["extension"]>;
/** Whether a site's sign-in came from a browser, by the extension, and is kept here until the person removes it. */
export const isFromExtension = (r: SignIn): boolean =>
  r.source === "extension" && r.actions.some((a) => a.code === "remove");
/** The setting's record; undefined from a core that has no such setting. */
export const useExtensionSetting = (): Setting | undefined =>
  useStore().settings.find((r) => r.ref.key === "browser_extension");
/** Whether this Arroxy offers the extension at all, which it does once a store has it. */
export const useOffersExtension = (): boolean => useExtensionSetting()?.extension !== undefined;

/**
 * Whether the sidebar points at the extension: in the app's own window, where
 * a browser here can be given it and would find Arroxy, until it has been used.
 */
export const useExtensionToAdd = (): boolean => {
  const { shell, queue } = useStore();
  return (
    useExtensionSetting()?.extension?.canAdd === true &&
    shell !== undefined &&
    queue.usedFeatures?.includes("extension") === false
  );
};
