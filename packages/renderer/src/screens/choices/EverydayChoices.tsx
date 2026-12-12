// The choices of a download as a side pane shows them: the everyday
// ones first, then every other choice folded by group. The paste's pane and a
// question's pane show this same editor, over their own layer.
import { type ComponentProps } from "react";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import type { Key } from "@/view/choices";

/** The choices shown above the folded groups. */
export const everyday: ReadonlyArray<Key> = ["kind", "quality.height", "subtitles.languages"];

type Editor = Omit<ComponentProps<typeof ChoiceEditor>, "only" | "rest" | "perInput" | "level">;

export function EverydayChoices(editor: Editor) {
  return (
    <div className="flex flex-col gap-4">
      <ChoiceEditor {...editor} only={everyday} />
      <ChoiceEditor {...editor} rest={everyday} folded />
    </div>
  );
}
