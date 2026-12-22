// What came over from old Arroxy, told short with the whole account behind
// Details: as the queue's notice, and on first start's last screen.

import { ChevronDown } from "lucide-react";
import { importedLines } from "@arroxy/client/text";
import { ActionIcon } from "@/components/action-icon";
import { Mascot } from "@/components/mascot";
import { NoticeLine, type NoticeShown } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useText } from "@/i18n";
import type { Action, Fill, WriteReport } from "@/store";
import { useActionText } from "@/view/action";
import { type Imported, toldShort, toldWhole } from "./oldData";
import { SignInAgain } from "./SignInAgain";

/** The button that shows and hides the whole account, inside a `Collapsible`. */
function Details() {
  const x = useText();
  return (
    <CollapsibleTrigger render={<Button size="xs" variant="outline" className="group" />}>
      {x.t("oldData.details")}
      <ChevronDown className="transition-transform group-data-panel-open:rotate-180" aria-hidden />
    </CollapsibleTrigger>
  );
}

function Lines({ lines }: { lines: ReadonlyArray<string> }) {
  return (
    <ul className="flex flex-col gap-1 text-sm wrap-anywhere text-muted-foreground">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * The notice that carries `imported`: what matters in place of its words,
 * which Details then holds with the rest of the account and What's new.
 */
export function CameOverNotice({
  n,
  imported,
  run,
  className,
}: {
  n: NoticeShown;
  imported: Imported;
  run: (a: Action, fills?: ReadonlyArray<Fill>) => Promise<WriteReport | undefined> | undefined;
  className?: string;
}) {
  const x = useText();
  const label = useActionText();
  const { sentences, well } = toldShort(x, imported);
  // What's new answers the first question, about settings too.
  const first = n.code === "updated";
  const notes = n.actions.find((a) => a.code === "release_notes");
  const lines = [
    // Its own words, where `sentences` took their place.
    ...(first && sentences.length > 0 ? [x.code("notice", n)] : []),
    ...(first ? [importedLines(x.t, x.lang, imported).news] : []),
    ...toldWhole(x, imported, first),
  ];
  return (
    <Collapsible>
      <NoticeLine
        n={{ ...n, actions: n.actions.filter((a) => a !== notes) }}
        run={run}
        className={className}
        // Drawn over its margins, so it takes the usual mark's 16 px.
        icon={well ? <Mascot pose="finished" className="-m-1 size-6" /> : undefined}
        words={sentences.length > 0 ? sentences.join(" ") : undefined}
        buttons={
          <>
            <SignInAgain signIns={imported.signIns} />
            {lines.length > 0 ? <Details /> : null}
          </>
        }
        after={
          <CollapsibleContent className="flex flex-col items-start gap-2 pb-1">
            <Lines lines={lines} />
            {notes === undefined ? null : (
              <Button size="xs" variant="outline" onClick={() => void run(notes)}>
                <ActionIcon code={notes.code} />
                {label(notes)}
              </Button>
            )}
          </CollapsibleContent>
        }
      />
    </Collapsible>
  );
}

/** The same account in first start's card, whose heading says where it is from. */
export function CameOverCard({ imported }: { imported: Imported }) {
  const x = useText();
  const { sentences } = toldShort(x, imported);
  const lines = toldWhole(x, imported, true);
  if (sentences.length === 0) return null;
  return (
    <Collapsible className="flex flex-col items-start gap-2 px-4 py-3 text-start text-sm">
      <p className="text-pretty">{sentences.join(" ")}</p>
      {lines.length > 0 ? <Details /> : null}
      <CollapsibleContent>
        <Lines lines={lines} />
      </CollapsibleContent>
    </Collapsible>
  );
}
