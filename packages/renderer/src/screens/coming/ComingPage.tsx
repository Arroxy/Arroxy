// A coming feature's preview page: what it will do, when, and the ways on.
// It is a page like any screen's, never a disabled one.
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/mascot";
import { Page } from "@/components/page";
import { useText } from "@/i18n";
import { useOff } from "@/store";
import { COMING, comingOf, stillComing } from "@/view/coming";
import { useOffersExtension } from "@/view/extension";
import type { At, Screen } from "@/view/nav";
import { WantThis } from "./WantThis";

/**
 * `names` joined as `lang` joins a list, each name by its place, in the pieces
 * a line may break between: a comma stays with the name before it, an "and"
 * with the name after it.  Where only a comma stands before the last name, as
 * in Japanese, the last two stay together, so the last never stands alone.
 */
const joined = (lang: string, names: ReadonlyArray<string>) => {
  const pieces: Array<Array<string | number>> = [[0]];
  const between = new Intl.ListFormat(lang)
    .formatToParts(names)
    .filter((p) => p.type === "literal");
  for (const [i, { value }] of between.entries()) {
    const [, comma = "", gap = "", and = ""] = /^(\p{P}*)(\s*)(.*)$/su.exec(value)!;
    const before = pieces.at(-1)!;
    if (comma !== "") before.push(comma);
    if (and === "" && i === between.length - 1) before.push(gap, i + 1);
    else pieces.push([gap], and === "" ? [i + 1] : [and, i + 1]);
  }
  return pieces;
};

export function ComingPage({
  id,
  ask = false,
  go,
}: {
  id: string | undefined;
  /** The page opens with its vote's question showing. */
  ask?: boolean;
  go: (s: Screen, at?: At) => void;
}) {
  const x = useText();
  const entry = (id === undefined ? undefined : comingOf(id)) ?? COMING[0];
  const off = useOff();
  const others = stillComing(off, useOffersExtension()).filter(
    (c) => c.stage === entry.stage && c.id !== entry.id,
  );
  const name = x.t(`coming.${entry.id}.name`);
  return (
    <Page title={name}>
      {/* Keyed by the entry, so the vote of one never stands on another. */}
      <div key={entry.id} className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-10">
        <Mascot pose="hi" className="size-14" />
        <p className="text-xs text-muted-foreground">{x.t(`coming.line.${entry.stage}`)}</p>
        <h2 className="text-lg font-semibold">{x.t(`coming.${entry.id}.heading`)}</h2>
        <p className="text-sm text-muted-foreground">{x.t(`coming.${entry.id}.body`)}</p>
        <ul
          aria-label={x.t("coming.points")}
          className="flex list-disc flex-col gap-1 ps-5 text-sm text-muted-foreground"
        >
          <li>{x.t(`coming.${entry.id}.point1`)}</li>
          <li>{x.t(`coming.${entry.id}.point2`)}</li>
        </ul>
        <WantThis id={entry.id} name={name} startAsking={ask} />
        {others.length === 0 ? null : (
          <p className="text-xs text-muted-foreground">
            <span>{x.t(`coming.also.${entry.stage}`)}</span>{" "}
            {joined(
              x.lang,
              others.map((c) => x.t(`coming.${c.id}.name`)),
            ).map((piece, i) => {
              const said = piece.map((part) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <Button
                    key={part}
                    variant="link"
                    className="h-auto min-h-0 p-0 text-xs font-normal text-inherit underline"
                    onClick={() => go("coming", { coming: others[part]!.id })}
                  >
                    {x.t(`coming.${others[part]!.id}.name`)}
                  </Button>
                ),
              );
              return piece.length === 1 ? (
                <Fragment key={i}>{said}</Fragment>
              ) : (
                <span key={i} className="whitespace-nowrap">
                  {said}
                </span>
              );
            })}
          </p>
        )}
      </div>
    </Page>
  );
}
