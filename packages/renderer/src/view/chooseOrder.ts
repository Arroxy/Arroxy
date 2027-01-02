// The one order the blocks of a download's formats and choices stand in: each
// kind of format, the pinned choices and each section of the others.  The
// person sets it for this device in the Choose first panel or in Settings;
// every editor of choices follows it.
import { useMemo } from "react";
import { codeKey } from "@arroxy/client/text";
import type { ChoiceGroupId } from "@arroxy/client/choices";
import { filledIn } from "@arroxy/client/order";
import { type ChooseBlock, chooseBlocks } from "@arroxy/contract/writes";
import type { useText } from "@/i18n";
import { useStore } from "@/store";
import { usePins } from "./pins";

export type BlockId = typeof ChooseBlock.strict.Type;

/** The blocks that are formats, or stand among them: the others are choices. */
const formats = ["picture", "sound", "together", "subtitles", "part"] as const;
export type FormatBlock = (typeof formats)[number];
export const isFormat = (id: BlockId): id is FormatBlock =>
  (formats as ReadonlyArray<string>).includes(id);

type ChoicesBlock = Exclude<BlockId, FormatBlock | "pinned">;
const blocks = {
  what: "basics",
  subtitles: "subtitle_choices",
  where: "files",
  lists: "lists",
  picture: "picture_choices",
  sound: "sound_choices",
  fileTypes: "file_types",
  extras: "extras",
  sponsorBlock: "sponsorblock",
  library: "library",
  torrents: "torrents",
} as const satisfies { readonly [G in ChoiceGroupId]: ChoicesBlock };
/** The block each section of the choices (`choiceGroups`) is, and back. */
export const blockOf = (section: ChoiceGroupId): ChoicesBlock => blocks[section];
export const sectionOf = (id: ChoicesBlock) =>
  (Object.keys(blocks) as ReadonlyArray<ChoiceGroupId>).find((g) => blocks[g] === id)!;

/** A block's name where the blocks are listed together, so a section named as a kind of format says it holds choices. */
export const blockName = (x: ReturnType<typeof useText>, id: BlockId): string =>
  id === "picture" || id === "sound"
    ? x.t(`formats.${id}`)
    : id === "together"
      ? x.t("formats.both")
      : id === "subtitles"
        ? x.t("picker.subtitles.name")
        : id === "part"
          ? x.t(codeKey("value", "ChoiceKey.section.range"))
          : id === "pinned"
            ? x.t("choices.pinned")
            : id === "picture_choices" || id === "sound_choices" || id === "subtitle_choices"
              ? x.t(`arrange.${id}`)
              : x.t(`choices.group.${sectionOf(id)}`);

/** Every block in the person's order: of what is kept, each this version knows, once, and the others after the one each usually follows. */
const blocksIn = (kept: ReadonlyArray<string>): ReadonlyArray<BlockId> =>
  filledIn(
    [...new Set(kept)].filter((id): id is BlockId =>
      (chooseBlocks as ReadonlyArray<string>).includes(id),
    ),
    chooseBlocks,
  );

/**
 * This device's order, and what changes it. `whole`: the download at hand is
 * best as one file with picture and sound together, whose block leads while
 * the person has set no order.
 */
export function useChooseOrder(whole = false) {
  const s = useStore();
  const pins = usePins();
  const { chooseOrder } = s.prefs;
  const order = useMemo((): ReadonlyArray<BlockId> => {
    const all = blocksIn(chooseOrder);
    return chooseOrder.length === 0 && whole
      ? ["together", ...all.filter((id) => id !== "together")]
      : all;
  }, [chooseOrder, whole]);
  const pinsMoved = pins?.pins?.order !== undefined;
  return {
    order,
    /** Kept as it is, be it Arroxy's own: what the person saw and left so. */
    keep: (next: ReadonlyArray<BlockId>) => {
      if (next.some((id, i) => id !== order[i])) s.setPrefs({ chooseOrder: next });
    },
    /** What puts back Arroxy's order, the pinned choices' own included; undefined while neither is changed. */
    back:
      chooseOrder.length === 0 && !pinsMoved
        ? undefined
        : () => {
            if (chooseOrder.length > 0) s.setPrefs({ chooseOrder: null });
            if (pinsMoved) pins?.arrange(undefined);
          },
  };
}

/** `order` with those of it in `next` standing as there, and every other one in its place. */
export const within = <T>(order: ReadonlyArray<T>, next: ReadonlyArray<T>): ReadonlyArray<T> => {
  let at = 0;
  return order.map((id) => (next.includes(id) ? next[at++]! : id));
};
