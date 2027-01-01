// Translating every text of a playlist into one language, each shown under its
// own lines once it is opened.
import { useState } from "react";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useText } from "@/i18n";
import { type Action, useStoreNow } from "@/store";
import { useAct } from "@/view/action";
import { windowName } from "@/view/language";
import { slotOf } from "@/view/slots";
import { useKeepTranslator } from "../../settings/ai/ModelPicker";
import { nothingToast } from "../translate/nothing";
import { Into, intoFills, useOwnModel } from "../translate/Translate";

const none = () => false;

/** `action`: what the core offers on the playlist's videos with a text, where it does; `every`: whether those are all its videos. */
export function TranslateAll({ action, every }: { action: Action | undefined; every: boolean }) {
  const x = useText();
  const now = useStoreNow();
  const act = useAct();
  const keep = useKeepTranslator();
  const model = useOwnModel();
  const [open, setOpen] = useState(false);
  const slot = action && slotOf(action, "language");
  if (action?.reach === undefined || slot === undefined || model === undefined) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <Languages aria-hidden />
        {x.t(every ? "transcripts.set.translate" : "transcripts.set.translateThose", {
          count: action.reach.count,
        })}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={x.t("choices.languages.search")}
        className="w-80 max-w-[calc(100vw-2rem)] gap-1 p-1"
      >
        <Into
          made={none}
          pick={(language, by, told) => {
            setOpen(false);
            void act(action, intoFills(slot, language, by, told)).then((r) => {
              void keep(by, [r]);
              const nothing =
                r && nothingToast([r], windowName(language, x.lang), action.reach!.count);
              if (nothing) now().toast(nothing);
            });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
