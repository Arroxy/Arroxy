// The dev app's Scenarios screen: the contact sheet (packages/renderer/dev/catalog/sheet.ts)
// in the window like any other screen, from a sidebar item.  Only a
// checkout's app has it: the shell's second preload gives the page
// `arroxyDev` (packages/shell/src/devPreload.cjs), and App.tsx loads this
// module only when the build isn't a package's (`DEV_APP`).  A card still
// opens its scenario in a window of its own.

import { LayoutGrid } from "lucide-react";
import { useEffect, useState } from "react";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

type Dev = { readonly sheet: () => Promise<string> };
const dev = () => (globalThis as { arroxyDev?: Dev }).arroxyDev;

/** The sidebar's item; nothing where the page has no `arroxyDev`, as in a browser. */
export default function ScenariosItem({
  active,
  onClick,
}: {
  active: boolean;
  onClick: () => void;
}) {
  if (dev() === undefined) return null;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className="data-active:text-sidebar-primary"
        onClick={onClick}
        tooltip="Scenarios"
      >
        <LayoutGrid aria-hidden />
        <span>Scenarios</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** The sheet, once its server answers its address. */
export function ScenariosScreen() {
  const [at, setAt] = useState<{ readonly address: string } | { readonly why: string }>();
  useEffect(() => {
    dev()
      ?.sheet()
      .then(
        (address) => setAt({ address }),
        (e: unknown) => setAt({ why: e instanceof Error ? e.message : String(e) }),
      );
  }, []);
  if (at === undefined)
    return <p className="p-4 text-sm text-muted-foreground">Starting the sheet…</p>;
  if ("why" in at) return <p className="p-4 text-sm text-destructive">{at.why}</p>;
  return <iframe src={at.address} title="Scenarios" className="size-full border-0" />;
}
