// "Why this pick": the core's ranked reasons behind each part's format
// in the quality rule's order, as `plan` and `get` report them. The
// reasons that decided the pick show; the rest fold under the full order.
// Each reason names the choice it serves, read from that choice's row: its
// value and where it comes from. Before Arroxy looks the link up there are
// no picks, only the order. All wording is the window's; every judgment is
// the core's.
import { codeKey } from "@arroxy/client/text";
import { useState } from "react";
import { CircleCheck, CircleHelp, CircleMinus, CircleX, Info, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Plan, Profile, Task } from "@/store";
import { useText } from "@/i18n";
import { useLayerName, useValueText } from "@/screens/choices/words";
import type { Key } from "@/view/choices";
import { useFormatLabel } from "./FormatGrid";
import { PartTitle } from "./PartTitle";
import { shownReasons, shownVerdict } from "@/view/formats";

type Planned = Plan["planned"][number];
type PartPick = NonNullable<Planned["picks"]>[number];
type Reason = PartPick["reasons"][number];
type Format = NonNullable<Task["offer"]>["formats"][number];
type Choices = Task["resolved"];
type Row = { readonly value?: unknown; readonly layer: string; readonly source?: string };

// A verdict a newer core sends that this window doesn't know reads as unknown.
// `steered`: the window's own, for a limit of Automatic's that nothing met.
const verdictIcon: Readonly<Record<string, LucideIcon>> = {
  met: CircleCheck,
  outranked: CircleMinus,
  steered: CircleMinus,
  not_offered: CircleX,
};

export function WhyPick({
  picks,
  formats,
  choices,
  profile,
  sample = false,
  note,
}: {
  picks: ReadonlyArray<PartPick>;
  /** The offer's formats, to name each pick. */
  formats: ReadonlyArray<Format>;
  /** The resolved choices the reasons serve, by key. */
  choices: Choices | Planned["choices"];
  /** The profile, which names the rows it gives. */
  profile?: Profile | undefined;
  /** The plan is over the library type's sample offer: the order only. */
  sample?: boolean;
  /** What the place says of its marks, under the intro. */
  note?: string;
}) {
  const x = useText();
  const shown = picks.filter((p) => !p.thumbnail);
  if (!shown.length) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="xs" />}>
        <Info aria-hidden />
        {x.t("why.open")}
      </PopoverTrigger>
      <PopoverContent
        capped
        className="max-h-[min(70svh,var(--available-height))] w-96 overflow-y-auto"
        align="start"
      >
        <PopoverHeader>
          <PopoverTitle>{x.t("why.title")}</PopoverTitle>
          <PopoverDescription>{x.t(sample ? "why.sample" : "why.intro")}</PopoverDescription>
          {note === undefined ? null : <p className="text-xs text-muted-foreground">{note}</p>}
        </PopoverHeader>
        {shown.map((p) => (
          <PartReasons
            key={p.part}
            p={p}
            formats={formats}
            // Each choice's row, read only for its value and layer.
            choices={choices as Readonly<Record<string, Row | undefined>>}
            profile={profile}
          />
        ))}
      </PopoverContent>
    </Popover>
  );
}

function PartReasons({
  p,
  formats,
  choices,
  profile,
}: {
  p: PartPick;
  formats: ReadonlyArray<Format>;
  choices: Readonly<Record<string, Row | undefined>>;
  profile?: Profile | undefined;
}) {
  const x = useText();
  const label = useFormatLabel();
  const [all, setAll] = useState(false);
  const f = formats.find((g) => g.id === p.format);
  const list = shownReasons(p.reasons, all);
  return (
    <section className="flex flex-col gap-1.5 border-t pt-2 first-of-type:border-t-0 first-of-type:pt-0">
      <h4 className="text-xs font-semibold">
        <PartTitle kind={p.kind} />
        {f ? <span className="font-normal text-muted-foreground"> · {label(f)}</span> : null}
      </h4>
      {p.by !== "ranked" ? (
        <p className="text-xs text-muted-foreground">
          {x.t(`why.by.${p.by}`, { defaultValue: "" })}
        </p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {list.map((r) => (
            <ReasonRow
              key={r.code}
              r={r}
              n={p.reasons.indexOf(r) + 1}
              reasons={p.reasons}
              choices={choices}
              profile={profile}
            />
          ))}
        </ol>
      )}
      {p.by === "ranked" && (all || list.length < p.reasons.length) ? (
        <Button variant="outline" size="xs" className="self-start" onClick={() => setAll(!all)}>
          {all ? x.t("why.fewer") : x.t("why.all", { count: p.reasons.length })}
        </Button>
      ) : null}
    </section>
  );
}

function ReasonRow({
  r,
  n,
  reasons,
  choices,
  profile,
}: {
  r: Reason;
  n: number;
  reasons: ReadonlyArray<Reason>;
  choices: Readonly<Record<string, Row | undefined>>;
  profile?: Profile | undefined;
}) {
  const x = useText();
  const show = useValueText();
  const layerName = useLayerName(profile);
  const text = (q: Pick<Reason, "code" | "message">) => x.code("rank_reason", q);
  const row = r.choice ? choices[r.choice] : undefined;
  const verdict = shownVerdict(r.verdict, row?.source);
  const Icon = verdict ? (verdictIcon[verdict] ?? CircleHelp) : undefined;
  const by = r.by ? reasons.find((q) => q.code === r.by) : undefined;
  return (
    <li className="flex gap-2 text-xs">
      <span className="w-4 shrink-0 text-end text-muted-foreground tabular-nums">{n}</span>
      {Icon ? (
        <Icon
          className={
            r.decided ? "size-3.5 shrink-0 text-primary" : "size-3.5 shrink-0 text-muted-foreground"
          }
          aria-label={x.t(`why.verdict.${verdict}`, { defaultValue: x.t("why.verdict.unknown") })}
        />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={r.decided ? "font-medium" : undefined}>{text(r)}</span>
        {r.decided ? <span className="text-primary"> · {x.t("why.decided")}</span> : null}
        {verdict && verdict !== "met" ? (
          <span className="block text-muted-foreground">
            {by
              ? x.t("why.outrankedBy", { reason: text(by) })
              : x.t(`why.verdict.${verdict}`, { defaultValue: x.t("why.verdict.unknown") })}
          </span>
        ) : null}
        {/* A reason no choice serves, the site's or Arroxy's, says whose in its own words. */}
        {r.choice ? (
          <span className="block text-muted-foreground">
            {row?.value === undefined
              ? x.t("why.servesAutomatic", {
                  choice: x.t(codeKey("value", `ChoiceKey.${r.choice}`), {
                    defaultValue: r.choice,
                  }),
                })
              : x.t(
                  row.value !== null && typeof row.value === "object"
                    ? "why.servesFrom"
                    : "why.serves",
                  {
                    choice: x.t(codeKey("value", `ChoiceKey.${r.choice}`), {
                      defaultValue: r.choice,
                    }),
                    value: show(r.choice as Key, row.value),
                    from: layerName(row.layer),
                  },
                )}
          </span>
        ) : null}
      </span>
    </li>
  );
}
