// The offered update on every screen (DESIGN.md, An update shows twice): a
// bar under the top row until the person closes it, and an item in the
// sidebar's foot for as long as the update is offered.  Settings, Updates and
// tools says the rest (update-details.tsx).
import { CircleAlert, CircleArrowUp, RotateCw, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { CodedText } from "@/components/coded";
import { DownloadProgress } from "@/components/download-progress";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Action } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { useGo } from "@/view/nav";
import { type Update, useUpdate } from "@/view/update";

/**
 * The bar, which lies over the main area under its top row, whichever screen,
 * page or pane that row is of: it says how tall it is on the element around it
 * (`--under-top`), and each top row leaves that much under itself (index.css).
 */
export function UpdateBar() {
  const u = useUpdate();
  return u?.notice === undefined ? null : <Bar u={u} notice={u.notice} />;
}

function Bar({ u, notice }: { u: Update; notice: NonNullable<Update["notice"]> }) {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const go = useGo();
  // Whether an action is under way, such as a Restart to update whose download runs first.
  const [busy, setBusy] = useState(false);
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    const around = el?.parentElement;
    if (!el || !around) return;
    const tell = () => around.style.setProperty("--under-top", `${el.offsetHeight}px`);
    tell();
    const seen = new ResizeObserver(tell);
    seen.observe(el);
    return () => {
      seen.disconnect();
      around.style.removeProperty("--under-top");
      // Focus in it, as after its ×, goes on to the item, not to nothing.
      if (el.contains(document.activeElement))
        document.querySelector<HTMLElement>("[data-update-item]")?.focus();
    };
  }, []);
  const press = (a: Action) => {
    setBusy(true);
    void act(a).finally(() => setBusy(false));
  };
  const dismiss = notice.actions.find((a) => a.code === "dismiss");
  const failed = u.state === "failed";
  const Icon = failed ? CircleAlert : CircleArrowUp;
  return (
    <section
      ref={bar}
      aria-label={x.t("update.label")}
      data-slot="update-bar"
      className="absolute inset-x-0 top-(--top-row-height,3rem) z-20 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-update py-1.5 ps-4 pe-2 text-sm text-foreground"
    >
      <Icon
        className={cn("size-4 shrink-0", failed ? "text-destructive" : "text-primary")}
        aria-hidden
      />
      <span className="min-w-0 flex-1 basis-[min(16rem,calc(100%-1.75rem))]">
        <bdi>
          {u.state === "downloading" ? (
            x.t("settings.update.downloading", { version: u.version })
          ) : u.state === "ready" ? (
            x.t("settings.update.ready", { version: u.version })
          ) : (
            <CodedText kind="notice" c={notice} />
          )}
        </bdi>
        {u.state === "downloading" && u.hold ? <> {x.code("hold", u.hold)}</> : null}
        {u.state === "ready" && !u.next && !u.byHand ? <> {x.t("action.restartHere")}</> : null}
      </span>
      {u.state === "downloading" && u.progress?.total ? (
        <span className="flex w-64 max-w-full shrink items-center gap-3 text-xs [&_[role=progressbar]]:bg-primary/25">
          <DownloadProgress
            inline
            progress={u.progress}
            label={x.t("settings.update.downloading", { version: u.version })}
          />
        </span>
      ) : null}
      <span className="ms-auto flex shrink-0 items-center gap-1">
        {u.byHand ? (
          <Button size="sm" onClick={() => go("settings", { settings: "updates" })}>
            {x.t("update.how")}
          </Button>
        ) : u.next ? (
          <Button
            size="sm"
            variant={u.state === "downloading" ? "outline" : "default"}
            disabled={busy}
            onClick={() => u.next && press(u.next)}
          >
            {label(u.next)}
          </Button>
        ) : null}
        {dismiss ? (
          <Hinted
            hint={label(dismiss)}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={label(dismiss)}
                onClick={() => press(dismiss)}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        ) : null}
      </span>
    </section>
  );
}

/** The sidebar's item: where the update stands in a few words, and the way to Settings, Updates and tools. */
export function UpdateItem() {
  const x = useText();
  const go = useGo();
  const u = useUpdate();
  if (u === undefined) return null;
  const failed = u.state === "failed";
  const Icon = failed ? CircleAlert : u.state === "ready" ? RotateCw : CircleArrowUp;
  const words = x.t(`update.item.${u.state}`, {
    version: u.version,
    percent: x.percent((u.progress?.done ?? 0) / (u.progress?.total || 1)),
  });
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-update-item=""
        tooltip={words}
        // Its words, longer in some languages, take a second line rather than be cut.
        className={cn(
          "h-auto min-h-8 font-medium [&>span:last-child]:whitespace-normal",
          failed
            ? "text-destructive hover:text-destructive"
            : "text-sidebar-primary hover:text-sidebar-primary",
        )}
        onClick={() => go("settings", { settings: "updates" })}
      >
        <Icon aria-hidden />
        <span className="tabular-nums">{words}</span>
      </SidebarMenuButton>
      {/* Among the icons alone, a dot says there is news. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute end-1 top-1 hidden size-2 rounded-full ring-2 ring-sidebar group-data-[collapsible=icon]:block",
          failed ? "bg-destructive" : "bg-sidebar-primary",
        )}
      />
    </SidebarMenuItem>
  );
}
