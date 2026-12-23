// The file's name for this one download, under its title: Arroxy's own in
// grey until the person types one.  Nothing typed is refused: where the file
// will be called something else, the line under the field says what and why,
// from the core's plan of the answer.
import { useId, useRef } from "react";
import { codeKey } from "@arroxy/client/text";
import { Undo2 } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Label } from "@/components/ui/label";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { useText } from "@/i18n";

/** What the plan says of the file's name, as far as the field reads it. */
export type PlannedName = {
  readonly stem?: string | undefined;
  readonly pattern?: string | undefined;
  readonly ending?: string | undefined;
  readonly cleaned?: true | undefined;
  readonly shortened?: true | undefined;
  readonly taken?: true | undefined;
};

type Says = {
  readonly name: string;
  readonly reasons: ReadonlyArray<"taken" | "cleaned" | "shortened">;
};
// What the file will be called and why, where that isn't what was typed.
const saysOf = (typed: string, planned: PlannedName | undefined): Says | undefined => {
  if (planned?.stem === undefined || typed.trim() === "") return undefined;
  const name = planned.ending === undefined ? planned.stem : `${planned.stem}.${planned.ending}`;
  return [planned.stem, name].includes(typed.trim())
    ? undefined
    : {
        name,
        reasons: (["taken", "cleaned", "shortened"] as const).filter((r) => planned[r] === true),
      };
};

export function NameField({
  typed,
  planned,
  waiting,
  set,
}: {
  /** The name the person typed; none while the file has Arroxy's. */
  typed: string | undefined;
  /** What the core's last plan of the answer says; none where it failed. */
  planned: PlannedName | undefined;
  /** Whether that plan is of an answer before the one on screen. */
  waiting: boolean;
  /** Takes what was typed; `undefined` goes back to Arroxy's name. */
  set: (name: string | undefined) => void;
}) {
  const x = useText();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const arroxys = planned?.pattern ?? planned?.stem;
  const ending = planned?.ending === undefined ? undefined : `.${planned.ending}`;
  // While the next plan is on its way the line before stays in its place,
  // faded, so the pane doesn't jump at each letter.
  const last = useRef<Says>(undefined);
  if (typed === undefined || planned === undefined) last.current = undefined;
  else if (!waiting) last.current = saysOf(typed, planned);
  const says = last.current;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Label htmlFor={id} className="shrink-0 text-sm font-medium">
          {x.t(codeKey("value", "ChoiceKey.fileName"))}
        </Label>
        <InputGroup
          className="flex-[1_1_14rem]"
          // Emptied, or typed back to Arroxy's, it is Arroxy's again, once
          // the focus leaves the field and its button.
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget)) return;
            if (typed !== undefined && ["", arroxys].includes(typed.trim())) set(undefined);
          }}
        >
          <InputGroupInput
            id={id}
            ref={input}
            dir="auto"
            spellCheck={false}
            className={cn(typed === undefined && "text-muted-foreground")}
            value={typed ?? arroxys ?? ""}
            placeholder={arroxys}
            aria-describedby={`${id}-ending ${id}-says`}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => set(e.target.value)}
          />
          <InputGroupAddon align="inline-end">
            {typed === undefined ? null : (
              <Hinted
                hint={x.t("question.fileName.back")}
                render={
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={x.t("question.fileName.back")}
                    onClick={() => {
                      set(undefined);
                      input.current?.focus();
                    }}
                  />
                }
              >
                <Undo2 aria-hidden />
              </Hinted>
            )}
            {ending === undefined ? null : (
              <InputGroupText>
                <span aria-hidden>{ending}</span>
                <span id={`${id}-ending`} className="sr-only">
                  {x.t("question.fileName.ending", { ending })}
                </span>
              </InputGroupText>
            )}
          </InputGroupAddon>
        </InputGroup>
      </div>
      {/* Always there, so a screen reader says what appears in it. */}
      <p
        id={`${id}-says`}
        aria-live="polite"
        className={cn("text-xs text-muted-foreground", waiting && "opacity-60")}
      >
        {says === undefined ? null : (
          <>
            <span className="block pt-1 [overflow-wrap:anywhere] text-foreground">
              {/* A name may run either way: U+2068 and U+2069 keep it whole in the line. */}
              {x.t("question.fileName.saves", { name: `\u2068${says.name}\u2069` })}
            </span>
            {says.reasons.map((r) => (
              <span key={r} className="block">
                {x.t(codeKey("fileName", r))}
              </span>
            ))}
          </>
        )}
      </p>
    </div>
  );
}
