// The lines of Several links that hold no link, each a name to search for:
// their ticks, and the one site all of them are searched on. Nothing is asked
// of a site before Look up.
import { useEffect, useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { PastedName } from "@arroxy/client/pasted-names";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RowsInSight } from "@/components/rows-in-sight";
import { type PlanPayload, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Found, nameTicked, type SeveralDraft, turn } from "@/view/several";

type Searches = {
  readonly on?: string | undefined;
  readonly searches: ReadonlyArray<{ readonly key: string; readonly name: string }>;
};
// The searches the core has, kept for the window's life: only an update changes them.
let known: Searches | undefined;

/** The sites names can be searched on, and the one they go to: the device's, once the core has said. */
export function useNameSearches(ask: boolean): Searches | undefined {
  const s = useStore();
  const [, setAnswered] = useState(false);
  useEffect(() => {
    if (!ask || known !== undefined) return;
    // The core's own answer about a word, which asks no site anything.
    const of = { _tag: "links", inputs: [{ _tag: "search", words: "a", match: {} }] };
    void s.plan({ of, light: true } as PlanPayload).then(
      ({ inputs }) => {
        const ip = inputs?.[0];
        if (ip?.searches === undefined) return;
        known = { on: ip.on, searches: ip.searches };
        setAnswered(true);
      },
      // Without it the picker doesn't show, and names go where the core sends them.
      () => {},
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record
  }, [ask]);
  return known && { ...known, on: s.prefs.namesOn ?? known.on };
}

export function SeveralNames({
  draft,
  setDraft,
  found,
  searches,
}: {
  draft: SeveralDraft;
  setDraft: (d: SeveralDraft) => void;
  found: Found;
  searches: Searches | undefined;
}) {
  const x = useText();
  const s = useStore();
  const on = useId();
  const { names } = found;
  const among = found.links.length > 0 && found.listed.size === 0;
  // A text of names alone shows them; beside links they are mostly a note's lines, and wait closed.
  const [opened, setOpened] = useState<boolean>();
  const open = opened ?? !among;
  const ticked = names.filter((n) => nameTicked(draft, found, n)).length;
  const all = ticked === names.length;
  const name = x.t(among ? "several.plainLines" : "several.names", { count: names.length });
  const byWords = new Map(names.map((n) => [n.words, n]));
  return (
    <section
      aria-label={name}
      data-ground="box"
      className="flex flex-col rounded-lg border bg-background"
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Checkbox
          checked={all}
          indeterminate={ticked > 0 && !all}
          onCheckedChange={() =>
            setDraft(
              turn(
                draft,
                names.map((n) => n.words),
                !all,
              ),
            )
          }
          aria-label={name}
        />
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          className="h-auto min-w-0 flex-1 justify-start gap-1 px-1 py-0.5 text-start font-normal"
          onClick={() => setOpened(!open)}
        >
          <span className="min-w-0 truncate font-medium">{name}</span>
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open ? "rotate-90" : "rtl:-scale-x-100",
            )}
            aria-hidden
          />
          {ticked > 0 && !all ? (
            <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
              {x.t("several.someTicked", { ticked, count: names.length })}
            </span>
          ) : null}
        </Button>
        {searches && ticked > 0 ? (
          <span className="flex items-center gap-2">
            <span id={on} className="text-xs text-muted-foreground">
              {x.pref("searchOn")}
            </span>
            <Select
              value={searches.on ?? null}
              onValueChange={(v) => v !== null && s.setPrefs({ namesOn: v })}
              items={searches.searches.map((q) => ({ value: q.key, label: q.name }))}
            >
              <SelectTrigger size="sm" className="text-xs" aria-labelledby={on}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {searches.searches.map((q) => (
                  <SelectItem key={q.key} value={q.key}>
                    {q.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        ) : null}
      </div>
      <p className="ps-9 pe-3 pb-2 text-xs text-muted-foreground">
        {x.t(among ? "several.plainNote" : "several.namesNote")}
      </p>
      {open ? (
        <RowsInSight
          label={name}
          className="rounded-none border-x-0 border-b-0"
          keys={names.map((n) => n.words)}
          row={(words) => (
            <NameLine
              n={byWords.get(words)!}
              ticked={nameTicked(draft, found, byWords.get(words)!)}
              onTurn={(to) => setDraft(turn(draft, [words], to))}
            />
          )}
        />
      ) : null}
    </section>
  );
}

function NameLine({
  n,
  ticked,
  onTurn,
}: {
  n: PastedName;
  ticked: boolean;
  onTurn: (on: boolean) => void;
}) {
  const x = useText();
  return (
    <div className="flex items-center gap-2 py-1 ps-9 pe-3 text-xs">
      <Checkbox checked={ticked} onCheckedChange={onTurn} aria-label={n.words} />
      <bdi className="min-w-0 truncate">{n.words}</bdi>
      {n.length === undefined ? null : (
        <span className="ms-auto shrink-0 text-muted-foreground tabular-nums">
          {x.length(n.length)}
        </span>
      )}
    </div>
  );
}
