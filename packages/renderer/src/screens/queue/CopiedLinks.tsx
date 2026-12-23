// The copied links waiting under the add bar's box: how many and of which
// sites, Open, which takes them as a paste of them does, and ✕.  Links the
// clipboard watch found are the person's only once they say so, so nothing is
// looked up and no pane opens before Open (ARCHITECTURE.md, Adds and
// subscriptions, "The link box holds one link").
import { ClipboardList, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/hint";
import { useText } from "@/i18n";
import { isOther } from "@/view/several";
import { hostOf } from "@/view/siteProfile";
import { useSitePlans } from "./SeveralLinks";

/** `main`: no Download waits for a press, so Open is the bar's one filled button. */
export function CopiedLinks({
  links,
  main,
  disabled,
  onOpen,
  onDrop,
}: {
  links: ReadonlyArray<string>;
  main: boolean;
  disabled: boolean;
  onOpen: () => void;
  onDrop: () => void;
}) {
  const x = useText();
  const { plans } = useSitePlans(links);
  const names = links.map((link) => {
    const ip = plans.get(link);
    return ip?.site === undefined || isOther(ip) ? (hostOf(link) ?? link) : x.name.site(ip.site);
  });
  const sites = new Intl.ListFormat(x.lang).format([...new Set(names)]);
  const count = links.length;
  const label = x.t("add.copied.label", { count, sites });
  return (
    <div
      role="group"
      aria-label={label}
      className="flex min-h-11 items-center gap-3 rounded-md bg-muted/40 py-2 ps-3 pe-2"
    >
      <ClipboardList className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span role="status" className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 text-sm font-medium">{x.t("add.copied.title", { count })}</span>
        <bdi className="min-w-0 truncate text-xs text-muted-foreground">{sites}</bdi>
      </span>
      {/* Its hint names every site, where the row cuts them. */}
      <Hinted
        hint={label}
        render={
          <Button
            size="sm"
            variant={main ? "default" : "outline"}
            disabled={disabled}
            onClick={onOpen}
          />
        }
      >
        {x.t("add.copied.open")}
      </Hinted>
      <Hinted
        hint={x.t("add.copied.drop", { count })}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("add.copied.drop", { count })}
            onClick={onDrop}
          />
        }
      >
        <X aria-hidden />
      </Hinted>
    </div>
  );
}
