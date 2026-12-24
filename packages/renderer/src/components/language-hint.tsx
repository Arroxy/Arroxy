// What the Language row says under it, in Settings and on first start.
import { type ReactNode, useState } from "react";
import { AskLanguage } from "@/components/ask-language";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { showLanguage, unfetched } from "@/lib/i18n";
import { windowName } from "@/view/language";

/**
 * What the Language row says under it: that Arroxy has no words for the
 * language this device's person asked for, where the core names one (the
 * device record's `lacking`), with Ask for it, by the device's action, unless
 * `ask` is false because the screen offers it elsewhere; that
 * the words of the language picked for `setting` (`""`: the system's)
 * couldn't be fetched, with Try again; or both. Undefined when neither.
 */
export function useLanguageHint(setting: string, ask = true): ReactNode | undefined {
  const x = useText();
  const s = useStore();
  const [trying, setTrying] = useState(false);
  const lacking = s.device?.lacking;
  const note = x.languageNote(lacking);
  const missing = unfetched(setting);
  const asking =
    lacking === undefined || !ask ? null : (
      <AskLanguage
        language={lacking}
        action={s.device?.actions.find((a) => a.code === "ask_for_language")}
      />
    );
  if (missing === undefined)
    return asking === null ? (
      note
    ) : (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {note === undefined ? null : <span>{note}</span>}
        {asking}
      </span>
    );
  const retry = () => {
    setTrying(true);
    void showLanguage(setting).finally(() => setTrying(false));
  };
  return (
    <>
      {note === undefined ? null : <span>{note}</span>}{" "}
      <span>
        {x.t("settings.languageUnfetched", {
          language: windowName(missing, x.lang),
          shown: windowName(x.lang, x.lang),
        })}
      </span>{" "}
      <Button
        variant="link"
        size="xs"
        className="h-auto min-h-0 px-0 underline decoration-primary/50"
        disabled={trying}
        onClick={retry}
      >
        {x.t("settings.languageRetry")}
      </Button>
      {asking === null ? null : <> {asking}</>}
    </>
  );
}
