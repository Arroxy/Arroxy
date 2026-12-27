// Explore as its loop shows it: the toolbar over a page of a made-up site,
// and Downloads beside it, as its panel stands there.  The app's own toolbar
// acts on the page the shell shows and can't be drawn without one, so this
// one has its buttons in its order, which the test that plays the loops holds
// it to (test/screens/canDo.test.ts).
import type { ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  House,
  Lock,
  PanelRight,
  RefreshCw,
  Shield,
  Wand2,
  ZoomIn,
} from "lucide-react";
import { SidebarToggle } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { useText } from "@/i18n";
import { activeProfileOf, profileName } from "@/view/profile";
import { useStore } from "@/store";
import { JustThisOnce } from "@/screens/queue/QuickSettings";

const none = () => undefined;
const Tool = ({
  name,
  children,
  off = false,
}: {
  name: string;
  children: ReactNode;
  off?: boolean;
}) => (
  <Button size="icon-sm" variant="ghost" aria-label={name} disabled={off}>
    {children}
  </Button>
);

export function ExplorePage({
  address,
  body,
  downloads,
}: {
  address: string;
  body: ReactNode;
  downloads: ReactNode;
}) {
  const x = useText();
  const { profiles, prefs } = useStore();
  const own = activeProfileOf(profiles, prefs.activeProfile);
  const profile = own ? profileName(x.t, own) : "";
  return (
    <>
      <div
        data-aim="toolbar"
        className="flex min-h-12 shrink-0 items-center gap-1 border-b px-2 py-1.5"
      >
        <SidebarToggle />
        <Tool name={x.t("explore.home")}>
          <House />
        </Tool>
        <Tool name={x.t("explore.back")}>
          <ArrowLeft className="rtl:-scale-x-100" />
        </Tool>
        <Tool name={x.t("explore.forward")} off>
          <ArrowRight className="rtl:-scale-x-100" />
        </Tool>
        <Tool name={x.t("explore.reload")}>
          <RefreshCw />
        </Tool>
        <span
          dir="ltr"
          className="mx-1 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-field px-2.5 font-mono text-sm"
        >
          <Lock className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{address}</span>
        </span>
        <Button size="icon-sm" variant="secondary" aria-label={x.t("explore.adBlock")}>
          <Shield />
        </Button>
        <Tool name={x.t("explore.pageZoom", { zoom: x.percent(1) })}>
          <ZoomIn />
        </Tool>
        <ButtonGroup className="ms-1 shrink-0">
          <Button size="sm">{x.t("explore.download")}</Button>
          <Button
            size="icon-sm"
            className="border-s! border-primary-foreground/20"
            aria-label={x.t("switcher.label", { profile })}
          >
            <ChevronDown />
          </Button>
        </ButtonGroup>
        <JustThisOnce
          look="icon"
          values={{}}
          onChange={none}
          resolved={undefined}
          saves={[]}
          downloads={1}
        />
        <Button
          size="icon-sm"
          variant="outline"
          className="shrink-0 rounded-full"
          aria-label={x.t("add.choose")}
        >
          <Wand2 />
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="w-8 shrink-0 px-0"
          aria-label={x.t("explore.downloads.hide")}
        >
          <PanelRight className="rtl:-scale-x-100" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-hidden">{body}</div>
        <div className="flex w-80 shrink-0 flex-col border-s">{downloads}</div>
      </div>
    </>
  );
}
