// Settings' Choose first panel: the order the blocks of a download's formats
// and choices stand in on this device, and the pinned choices' own, changed
// here as in the panel, with no link looked up.
import { ResetMark } from "@/components/page";
import { useFound } from "@/components/find";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useOffParts } from "@/store";
import { ArrangeBlocks } from "@/screens/choices/ArrangeBlocks";
import { pinnedRows, rowName } from "@/view/choiceEditor";
import { choiceGroups, type Key } from "@/view/choices";
import { blockName, blockOf, useChooseOrder } from "@/view/chooseOrder";
import { ordinaryVideo } from "@/view/formatRoom";
import { usePins } from "@/view/pins";

export function ChooseFirst() {
  const x = useText();
  const off = useOffParts();
  const pins = usePins();
  const { order, back } = useChooseOrder();
  const title = x.t("settings.choose.title");
  const found = useFound(title, {
    values: order.map((id) => blockName(x, id)),
    also: x.t("settings.also.choose"),
  });
  // A section whose every choice belongs to an area this core has off is nowhere.
  const gone = new Set<string>(
    choiceGroups.flatMap((g) =>
      g.rows.every((r) => off.choices.has(r.key)) ? [blockOf(g.id)] : [],
    ),
  );
  // With no download at hand, those the person pinned show whatever they would do in one.
  const own = (pins?.pins?.pinned ?? []) as ReadonlyArray<Key>;
  return (
    <section
      data-found={title}
      {...found}
      className={cn("flex flex-col gap-3", found.hidden && "hidden")}
    >
      <div className="px-1">
        <h2 className="flex min-h-6 items-center gap-1 text-base font-semibold">
          {title}
          {back ? <ResetMark label={x.t("arrange.back")} onReset={back} /> : null}
        </h2>
        <p className="text-xs text-muted-foreground">
          {x.t("settings.choose.hint", {
            first: x.t("add.bar.chooseFirst"),
            formats: x.t("add.bar.chooseFormats"),
          })}
        </p>
      </div>
      <ArrangeBlocks
        order={order.filter((id) => !gone.has(id))}
        formats={ordinaryVideo}
        pins={pinnedRows(x, { values: {}, below: {}, off, pins }, own).map(({ def }) => ({
          key: def.key,
          label: rowName(x, def.key),
        }))}
      />
    </section>
  );
}
