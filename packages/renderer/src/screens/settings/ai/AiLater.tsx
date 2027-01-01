// What makes texts and answers, in the places Sources.tsx and Models.tsx will
// give it, while a later release brings it: locked, with what each part will
// do and its vote.  A search in Settings finds none of it, as none of it can
// be set.
import type { ReactNode } from "react";
import { AudioLines, ChevronDown, Languages, Plus, Sparkles } from "lucide-react";
import { useFind } from "@/components/find";
import { Group, Row } from "@/components/page";
import { useText } from "@/i18n";
import { ComingHere, pill, useComesLater } from "@/screens/coming/ComingHere";
import { cn } from "@/lib/utils";

export function AiLater() {
  const x = useText();
  const [speech, translate, ask] = [
    useComesLater("speech"),
    useComesLater("translate"),
    useComesLater("ask"),
  ];
  const finding = useFind() !== "";
  if (finding || !(speech || translate || ask)) return null;
  const choice = (text: string): ReactNode => (
    <span className={cn(pill, "w-56 justify-between rounded-md text-muted-foreground")}>
      <span className="truncate">{text}</span>
      <ChevronDown aria-hidden />
    </span>
  );
  return (
    <>
      {ask ? (
        <Group title={x.t("settings.ai.services")} hint={x.t("settings.ai.servicesHint")}>
          <Row
            label={x.t("settings.ai.main")}
            hint={x.t("settings.ai.mainHint")}
            icon={<Sparkles aria-hidden />}
          >
            <ComingHere id="askVideo">
              <span className={pill}>
                <Plus aria-hidden />
                {x.t("settings.ai.add")}
              </span>
            </ComingHere>
          </Row>
        </Group>
      ) : null}
      {speech || translate ? (
        <Group title={x.t("settings.models.title")} hint={x.t("settings.models.hint")}>
          {speech ? (
            <Row label={x.t("settings.models.speech")} icon={<AudioLines aria-hidden />}>
              <ComingHere id="makeTranscripts">{choice(x.t("settings.models.add"))}</ComingHere>
            </Row>
          ) : null}
          {translate ? (
            <Row
              label={x.t("settings.ai.translating")}
              hint={x.t("settings.ai.translatingHint")}
              icon={<Languages aria-hidden />}
            >
              <ComingHere id="translateTexts">{choice(x.t("settings.models.add"))}</ComingHere>
            </Row>
          ) : null}
        </Group>
      ) : null}
    </>
  );
}
