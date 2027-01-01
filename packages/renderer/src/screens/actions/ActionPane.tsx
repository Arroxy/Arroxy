// An action on a downloaded file, such as Trim or Change container, in the
// side pane (DESIGN.md, "A look or a decision opens in the side pane"): a
// draft of the add the action's call is, its choices filled through the
// action's `choices` slot, planned as it stands. The core sorts the draft
// (`plan`'s `outcome`): a copy beside the file, the file remade in place, or
// nothing to change, so the pane never switches calls; its main button says
// which. Its rows show the person's choices over the call's own, which read
// as the action's until the person changes them.
// Each pass a layer beneath adds to a copy (`also`) is named, with the way
// to turn it off for this one, which writes the core's `off` into the draft,
// and one the add's choices turn off, with the way to turn it on (`on`).
// It follows the result as the core changes it while open: the action as
// the result lists it now, its main button disabled, with the reason, while
// the result can't take it (removed, away, being made, no longer offered).
import { useId, useState } from "react";
import { ignored } from "@arroxy/contract/codes";
import { Button } from "@/components/ui/button";
import { Pane } from "@/components/pane";
import { type Coded, useText } from "@/i18n";
import { type Action, type Result, useResultNow, useStore } from "@/store";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { useLayerName } from "@/screens/choices/words";
import { type Draft } from "@/view/choices";
import { beneathFrom, type Key } from "@/view/choices";
import { useCopies } from "@/view/copies";
import { usePlanWait } from "@/view/plan";
import { useActionText } from "@/view/action";
import { slotOf } from "@/view/slots";
import {
  actionBeneath,
  actionDraft,
  actionNow,
  alsoShown,
  ownChoices,
  turned,
} from "@/view/fileActions";
import { PartPicker } from "@/screens/details/PartPicker";
import type { Range } from "@/view/part";

/** The file's name, the last part of its path. */
const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

// The part picker's own.
const partKeys: ReadonlySet<Key> = new Set<Key>(["section.range", "cut"]);

export function ActionPane({
  action: opened,
  result: read,
  also: others = [],
  onClose,
}: {
  action: Action;
  result: Result;
  /** Other results the same is made of: the pane is drawn from the one, and the choices hold for all. */
  also?: ReadonlyArray<string> | undefined;
  onClose: () => void;
}) {
  const { action, result, why } = actionNow(
    opened.code,
    { action: opened, result: read },
    useResultNow(read.ref.id),
  );
  const several = others.length > 0;
  const whyId = useId();
  const x = useText();
  const s = useStore();
  const copies = useCopies();
  const label = useActionText();
  const layerName = useLayerName();
  const [draft, setDraft] = useState<Draft>({});
  const [sending, setSending] = useState(false);
  // The times typed for the part are no answer, so nothing is made of them.
  const [wrongTimes, setWrongTimes] = useState(false);
  const { fills, plan, shown } = actionDraft(action, draft);
  const answer = usePlanWait(plan as never);
  const planned = answer.plan?.planned[0];
  const outcome = planned?.outcome;
  // Of several, a change of the file itself is never made: each has its own pane for that.
  const changes = outcome === "in_place" && !several;
  const beneath = actionBeneath(
    beneathFrom(answer, planned?.choices, "add", layerName, undefined, undefined, true),
    ownChoices(action),
    label(action),
  );
  const media = result.files.find((f) => f.output === "media") ?? result.files[0];
  const file = media ? fileName(media.path) : result.message;
  // The choices the action is about, as the core names them; the part has
  // its own picker, open from the start when the part is all the action asks.
  const keys = (slotOf(action, "choices")?.keys ?? []) as ReadonlyArray<Key>;
  const part = keys.includes("section.range" as Key);
  const first = keys.filter((k) => k !== "section.range" && k !== "cut");
  // No part picked yet where that is all the action asks: the open picker says
  // what to do.
  const unpicked = part && first.length === 0 && draft["section.range" as Key] === undefined;
  // A pass whose choices the editor above shows is changed there.
  const also = alsoShown(planned?.also ?? [], first, ownChoices(action), draft);
  const turn = (r: (typeof also)[number]) => setDraft(turned(draft, r) as Draft);

  // What the copy would lack of what is asked, said before it is made.
  const lacks = planned?.notices ?? [];

  // The file's length, as it arrived, in seconds.
  const seconds = media?.arrived?.duration;
  // Why the core refuses the part asked, under the part picker.
  const partRefused = (
    planned?.choices as Readonly<Record<string, { refused?: Coded }>> | undefined
  )?.["section.range"]?.refused;
  const set = (k: string, v: unknown) => {
    const n: Record<string, unknown> = { ...draft };
    if (v === undefined) delete n[k];
    else n[k] = v;
    setDraft(n as Draft);
  };
  const send = async () => {
    setSending(true);
    try {
      if (several) {
        if ((await copies(action, [result.ref.id, ...others], fills)) > 0) onClose();
        return;
      }
      const sent = await s.send(action, fills);
      // One not known to be taken is told by a toast, and the pane keeps its draft.
      if (sent?.added?.length) onClose();
    } finally {
      setSending(false);
    }
  };
  return (
    <Pane
      title={label(action)}
      context={
        <span className="truncate">
          {several ? x.t("actionPane.several", { count: others.length + 1 }) : file}
        </span>
      }
      closeLabel={x.t("actionPane.close")}
      onClose={onClose}
      note={
        // Said as it changes: the main button's words change with it.
        <span aria-live="polite">
          {why !== undefined ? (
            <span id={whyId}>
              {x.t(`actionPane.notNow.${why}`, { defaultValue: x.t("actionPane.notNow.any") })}
            </span>
          ) : outcome === "in_place" ? (
            x.t(several ? "actionPane.notOfSeveral" : "actionPane.inPlaceNote")
          ) : outcome === "copy" ? (
            x.t(several ? "actionPane.copiesNote" : "actionPane.copyNote", { file })
          ) : null}
        </span>
      }
      actions={
        <Button
          size="sm"
          disabled={
            sending ||
            why !== undefined ||
            wrongTimes ||
            partRefused !== undefined ||
            // One of several may need nothing, which the core says of it as it is sent.
            (outcome !== "copy" && !changes && !(several && outcome === "nothing"))
          }
          aria-describedby={why === undefined ? undefined : whyId}
          variant={changes ? "destructive" : "default"}
          onClick={() => void send()}
        >
          {changes
            ? x.t("actionPane.changeFile")
            : x.t(several ? "actionPane.makeCopies" : "actionPane.makeCopy")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-3 text-sm">
        {(outcome === "nothing" && !unpicked && !several) || outcome === "not_built" ? (
          <p className="rounded-lg border p-3 text-muted-foreground">
            {outcome === "nothing"
              ? x.code("ignored", {
                  code: "nothing_to_change",
                  message: ignored.nothing_to_change.message,
                })
              : x.t(`actionPane.notBuiltWhy.${planned?.notBuilt}`, {
                  defaultValue: x.t("actionPane.notBuiltAny"),
                })}
          </p>
        ) : null}
        {lacks.map((n) => (
          <p key={n.code} className="rounded-lg border p-3 text-muted-foreground">
            {x.code("notice", n)}
          </p>
        ))}
        {part ? (
          <PartPicker
            name={x.t("actionPane.part")}
            offer={
              seconds === undefined
                ? undefined
                : { duration: Math.round(seconds * 1000), chapters: result.chapters }
            }
            current={draft["section.range" as Key] as Range | undefined}
            typed={undefined}
            cut={
              keys.includes("cut" as Key)
                ? {
                    exact: draft["cut" as Key] === "exact",
                    set: (exact) => set("cut", exact ? "exact" : "keyframes"),
                  }
                : undefined
            }
            refused={partRefused}
            size={planned?.size}
            onlyChoice={first.length === 0}
            onPick={(p) => {
              setWrongTimes(p.blocked === true);
              set("section.range", p.value);
            }}
            onWhole={() => {
              setWrongTimes(false);
              const n: Record<string, unknown> = { ...draft };
              delete n["section.range"];
              delete n["cut"];
              setDraft(n as Draft);
            }}
          />
        ) : null}
        <ChoiceEditor
          values={shown}
          onChange={setDraft}
          beneath={beneath}
          lead={first}
          perInput
          oneItem
          // The choices the action is for lead the pane, so no search stands above them.
          search={false}
          skip={part ? partKeys : undefined}
          between={
            also.length ? (
              <section className="flex flex-col gap-2" aria-label={x.t("actionPane.alsoLabel")}>
                <h3 className="text-xs font-medium text-muted-foreground">
                  {x.t("actionPane.alsoLabel")}
                </h3>
                <ul className="flex flex-col divide-y rounded-lg border">
                  {also.map((r) => {
                    const pass = x.t(`actionPane.pass.${r.row.pass}`, { defaultValue: r.row.pass });
                    return (
                      <li
                        key={`${r.row.pass}-${r.row.from}-${r.off}`}
                        className="flex items-center gap-2 px-3 py-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span
                            className={r.off ? "text-muted-foreground line-through" : undefined}
                          >
                            {pass}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {r.off
                              ? x.t("actionPane.offHere")
                              : x.t("actionPane.from", { layer: layerName(r.row.from) })}
                          </span>
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          aria-label={x.t(
                            r.off ? "actionPane.turnOnNamed" : "actionPane.turnOffNamed",
                            {
                              pass,
                            },
                          )}
                          onClick={() => turn(r)}
                        >
                          {r.off ? x.t("actionPane.turnOn") : x.t("actionPane.turnOff")}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null
          }
        />
      </div>
    </Pane>
  );
}
