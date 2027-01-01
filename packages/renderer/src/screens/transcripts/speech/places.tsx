// Where making a transcript shows on Transcripts and over an open text, by
// what each place there has at hand (make/).
import { ActionIcon } from "@/components/action-icon";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { None } from "@/screens/details/Transcript";
import type { Action } from "@/store";
import { useAct, useActionText } from "@/view/action";
import {
  canMake,
  FromSound,
  NotSpoken,
  OneText,
  Remaking as Remade,
  type ToMake,
} from "../make/OneText";
import type { Kept, OpenFile } from "../room/room";

export { CardState } from "../make/CardState";
export { MakeAll, TextsLine as Work } from "../make/TextsLine";

const ofFile = (file: OpenFile): ToMake => ({
  actions: file.actions,
  ...(file.making === undefined ? {} : { makingText: file.making }),
});

/** In a video's ⋯ menu: makes its transcript, by `action`, where the core offers one. */
export function MakeItem({ action }: { action: Action | undefined }) {
  const act = useAct();
  const label = useActionText();
  return action === undefined ? null : (
    <DropdownMenuItem onClick={() => void act(action)}>
      <ActionIcon code={action.code} />
      {label(action)}
    </DropdownMenuItem>
  );
}
/** Over an open text: that it is being made anew. */
export const Remaking = ({ file }: { file: OpenFile }) => <Remade of={ofFile(file)} />;
/** Beside where an open text comes from: makes it from the sound, or, where it is from there, again in another language. */
export const Again = ({ file, shown }: { file: OpenFile; shown: Kept }) =>
  shown.source === "speech" ? (
    <NotSpoken of={ofFile(file)} language={shown.language} />
  ) : (
    <FromSound of={ofFile(file)} />
  );
/** In an open file that has no text: makes one, and says how far it is or why there is none. */
export function MakeHere({ file }: { file: OpenFile }) {
  const x = useText();
  if (file.result !== undefined) return <None result={file.result} />;
  return canMake(ofFile(file)) ? (
    <OneText of={ofFile(file)} />
  ) : (
    <p className="text-sm text-muted-foreground">{x.t("text.none")}</p>
  );
}
