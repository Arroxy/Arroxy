// The one offer of the lines that pick a link's profile by themselves, to a
// person who used Arroxy before it had them: a notice of this device's
// record, among Downloads' own, until they take it, set a line, or say no.
import { Signpost } from "lucide-react";
import { column } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, useStore } from "@/store";
import { useAct } from "@/view/action";
import { useLinks, useShowLinks } from "@/view/links";
import { unsavedIn } from "@/view/refused";

export function LinksOffer() {
  const s = useStore();
  const x = useText();
  const act = useAct();
  const show = useShowLinks();
  const { offer, usual, nameOf, rest, kinds, only } = useLinks();
  if (offer === undefined) return null;
  const actionOf = (code: string) =>
    (offer.actions as ReadonlyArray<Action>).find((a) => a.code === code);
  const take = actionOf("turn_on_link_profiles");
  const no = actionOf("dismiss");
  const { sites, site } = offer.params as { readonly sites: number; readonly site?: string };
  const tryIt = async (a: Action) => {
    const r = await act(a);
    if (!r || unsavedIn(r)) return;
    // Each line goes back to unset, so the offer comes back with them.
    const undo = () =>
      void s.edit([
        ...[...kinds, ...only].map((l) => ({
          ref: { _tag: "setting", key: `${l.id}_profile` },
          patch: { value: null },
        })),
        ...(usual === undefined ? [] : [{ ref: s.device!.ref, patch: { activeProfile: rest } }]),
      ] as never);
    s.toast(
      usual === undefined
        ? { key: "links.offerDone", undo }
        : {
            key: "links.offerDoneUsual",
            values: { profile: nameOf(usual), was: nameOf(rest) },
            undo,
          },
    );
  };
  return (
    <div
      role="status"
      className={cn("flex flex-wrap items-center gap-2 border-b bg-muted/60 py-2 text-sm", column)}
    >
      <Signpost className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 basis-[min(18rem,calc(100%-1.5rem))]">
        <span className="font-medium">
          {x.t("links.offerText", { profile: nameOf(kinds[0]!.profile) })}
        </span>{" "}
        <span className="text-muted-foreground">
          {usual === undefined
            ? x.t("links.offerSame")
            : x.t("links.offerUsual", {
                profile: nameOf(usual),
                sites,
                site: site === undefined ? "" : x.name.site(site),
              })}
        </span>
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {take ? (
          <Button size="xs" variant="outline" onClick={() => void tryIt(take)}>
            {x.action(take)}
          </Button>
        ) : null}
        <Button size="xs" variant="outline" onClick={() => show()}>
          {x.t("links.offerSee")}
        </Button>
        {no ? (
          <Button size="xs" variant="outline" onClick={() => void act(no)}>
            {x.t("links.offerNo")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
