// The limits of several torrents at once: what the person doesn't touch stays as
// each has it.  One alone has them in its details (Limits.tsx).
import { type ReactNode, useId, useRef, useState } from "react";
import { SpeedField } from "@/components/speed-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { type EditItem, type Torrent, useStoreNow } from "@/store";
import { type Unsaved, unsaved } from "@/view/refused";
import { SaidLines } from "@/view/said";
import { SHARE_BACK, type Sharing } from "@/view/torrents";
import { useEndsAsk } from "./ends";
import { useTorrentSetting } from "./FirstVisit";
import { NumberField, useGoals } from "./NumberField";
import {
  backOf,
  kindOfSharing,
  kindsOfSharing,
  OneOf,
  ruleOfKind,
  type SharingKind,
} from "./parts";

const numbers = ["down", "up", "connections", "uploads"] as const;
type Key = (typeof numbers)[number] | "sharing";
// What no choice is called, for several that differ.
const MIXED = "mixed" as const;

export function LimitsAsk({ ts, onClose }: { ts: ReadonlyArray<Torrent>; onClose: () => void }) {
  const x = useText();
  const now = useStoreNow();
  const ends = useEndsAsk();
  const usual = useTorrentSetting<Sharing>("sharing").value ?? SHARE_BACK;
  // What is written: null takes off what each has of its own.
  const [patch, setPatch] = useState<{ readonly [K in Key]?: unknown }>({});
  const [why, setWhy] = useState<Unsaved>();
  const differs = (key: Key) => new Set(ts.map((t) => JSON.stringify(t.spec[key]))).size > 1;
  /** What all of them have under `key`, or that they differ. */
  const held = (key: Key) => {
    if (key in patch) return { same: true, value: patch[key] ?? undefined };
    return differs(key)
      ? { same: false, value: undefined }
      : { same: true, value: ts[0]?.spec[key] };
  };
  const put = (key: Key, to: unknown) => {
    setWhy(undefined);
    // What is back as it was changes nothing, nor does a field over values that differ that
    // was emptied again: to take them off there is a button.
    const changes = differs(key)
      ? to !== undefined
      : JSON.stringify(to ?? undefined) !== JSON.stringify(ts[0]?.spec[key]);
    setPatch((was) =>
      Object.fromEntries([
        ...Object.entries(was).filter(([k]) => k !== key),
        ...(changes ? [[key, to ?? null]] : []),
      ]),
    );
  };
  const number = (key: (typeof numbers)[number]) => {
    const { same, value } = held(key);
    const label = x.t(`torrents.limits.${key}`);
    const isSpeed = key === "down" || key === "up";
    const placeholder = x.t(
      !same
        ? "torrents.limits.various"
        : isSpeed
          ? "torrents.limits.none"
          : "torrents.limits.usual",
    );
    return (
      <Line key={key} name={label}>
        {(id) => (
          <>
            {same ? null : (
              // An empty field can't be emptied.
              <Button
                size="xs"
                variant="ghost"
                aria-label={x.t("torrents.limits.takeOff", { name: label })}
                onClick={() => put(key, null)}
              >
                {x.t("common.clear")}
              </Button>
            )}
            {isSpeed ? (
              <SpeedField
                name={label}
                value={value as number | undefined}
                placeholder={placeholder}
                set={(to) => put(key, to)}
              />
            ) : (
              <NumberField
                labelledBy={id}
                value={value as number | undefined}
                placeholder={placeholder}
                whole
                set={(to) => put(key, to)}
              />
            )}
          </>
        )}
      </Line>
    );
  };
  const rule = held("sharing");
  const after = x.t("torrents.ask.after");
  const touched = Object.keys(patch).length > 0;
  const back = (rule.value as Sharing | undefined)?._tag === "share_back" ? rule.value : undefined;
  const goal = useGoals(back as Parameters<typeof useGoals>[0], (to) => put("sharing", to));
  const box = useRef<HTMLDivElement>(null);
  const save = async () => {
    // One that can't be taken says why under it, and stays to be mended.
    const wrong = box.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    if (wrong) return wrong.focus();
    if (!touched) return onClose();
    const changes = ts.map((t) => ({ ref: t.ref, patch }));
    const no = await ends.inTurn(changes, () =>
      unsaved(now().edit(changes as unknown as ReadonlyArray<EditItem>)),
    );
    if (no === false) return;
    if (no) setWhy(no);
    else onClose();
  };
  return (
    <Dialog open disablePointerDismissal={touched} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{x.t("torrents.limits.ofSeveral", { count: ts.length })}</DialogTitle>
          <DialogDescription>{x.t("torrents.limits.several")}</DialogDescription>
        </DialogHeader>
        <div ref={box} className="flex flex-col gap-2 text-sm">
          {numbers.map(number)}
          <Line name={after}>
            {() => (
              <span className="w-52 max-w-full">
                <OneOf<SharingKind | "usual" | typeof MIXED>
                  label={after}
                  value={
                    !rule.same
                      ? MIXED
                      : rule.value === undefined
                        ? "usual"
                        : kindOfSharing(rule.value as Sharing)
                  }
                  options={[
                    ...(rule.same ? [] : [{ key: MIXED, label: x.t("torrents.limits.various") }]),
                    { key: "usual" as const, label: x.t("torrents.limits.notOwn") },
                    ...kindsOfSharing.map((key) => ({ key, label: x.t(`torrents.ask.${key}`) })),
                  ]}
                  onPick={(to) => {
                    if (to === MIXED) return;
                    put(
                      "sharing",
                      to === "usual"
                        ? null
                        : ruleOfKind(to, backOf((rule.value as Sharing | undefined) ?? usual)),
                    );
                  }}
                />
              </span>
            )}
          </Line>
          {back
            ? (["ratio", "hours"] as const).map((key) => (
                <Line key={key} name={x.t(`torrents.limits.${key}`)}>
                  {(id) => (
                    <NumberField
                      labelledBy={id}
                      value={(back as { readonly [K in typeof key]?: number })[key]}
                      placeholder={x.t("torrents.limits.none")}
                      set={(to) => goal({ [key]: to })}
                    />
                  )}
                </Line>
              ))
            : null}
        </div>
        {why ? (
          <div role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
            {"lines" in why ? <SaidLines lines={why.lines} /> : why.reason}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {x.t("common.cancel")}
          </Button>
          {/* Never greyed out: a number being typed counts only once its field is left. */}
          <WorkingButton press={save}>{x.t("torrents.sort.save")}</WorkingButton>
        </DialogFooter>
        {ends.dialog}
      </DialogContent>
    </Dialog>
  );
}

function Line({ name, children }: { name: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <span id={id}>{name}</span>
      <span className="flex min-w-0 items-center gap-2">{children(id)}</span>
    </div>
  );
}
