// The offered update on every screen (DESIGN.md, An update shows twice): a
// bar under the top row until the person closes it, and an item in the
// sidebar's foot for as long as the update is offered.  Settings, Updates and
// tools says the rest (update-details.tsx).
import { CircleAlert, CircleArrowUp, RotateCw, X } from "lucide-react";
import { CodedText } from "@/components/coded";
import { DownloadProgress } from "@/components/download-progress";
import { Hinted } from "@/components/hint";
import { WithOffered } from "@/components/offered-notes";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAct, useActionText } from "@/view/action";
import { useGo } from "@/view/nav";
import { UpdateButtons } from "@/components/update-buttons";
import { type Update, useUpdate, useUpdateLine } from "@/view/update";

/** The bar (top-bar.tsx). */
export function UpdateBar() {
  const u = useUpdate();
  return u?.notice === undefined ? null : <Bar u={u} notice={u.notice} />;
}

function Bar({ u, notice }: { u: Update; notice: NonNullable<Update["notice"]> }) {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const go = useGo();
  const line = useUpdateLine();
  const dismiss = notice.actions.find((a) => a.code === "dismiss");
  const failed = u.state === "failed";
  const Icon = failed ? CircleAlert : CircleArrowUp;
  return (
    // Focus in it, as after its ×, goes on to the item, not to nothing.
    <TopBar label={x.t("update.label")} slot="update-bar" next="[data-update-item]">
      <Icon
        className={cn("size-4 shrink-0", failed ? "text-destructive" : "text-primary")}
        aria-hidden
      />
      <span className="min-w-0 flex-1 basis-[min(16rem,calc(100%-1.75rem))]">
        <bdi>
          {u.state === "downloading" || u.state === "ready" || u.state === "saved" ? (
            line(u)
          ) : u.portable && !failed ? (
            x.t("update.portable", { version: u.version })
          ) : (
            <CodedText kind="notice" c={notice} />
          )}
        </bdi>
        {u.state === "downloading" && u.hold ? <> {x.code("hold", u.hold)}</> : null}
        {u.state === "ready" && u.next.length === 0 && !u.byHand ? (
          <> {x.t(u.portable ? "action.installHere" : "action.restartHere")}</>
        ) : null}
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
      <span className="ms-auto flex flex-wrap items-center justify-end gap-1">
        {u.byHand ? (
          <WithOffered
            off={!u.toTake}
            align="end"
            render={() => (
              <Button size="sm" onClick={() => go("settings", { settings: "updates" })}>
                {x.t("update.how")}
              </Button>
            )}
          />
        ) : (
          <UpdateButtons u={u} card />
        )}
        {dismiss ? (
          <Hinted
            hint={label(dismiss)}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={label(dismiss)}
                onClick={() => void act(dismiss)}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        ) : null}
      </span>
    </TopBar>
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
  // On the portable version none of it is an update of the Arroxy that runs.
  const own =
    u.portable && (u.state === "offered" || u.state === "downloading" || u.state === "failed");
  const words = x.t(own ? `update.portableItem.${u.state}` : `update.item.${u.state}`, {
    version: u.version,
    percent: x.percent((u.progress?.done ?? 0) / (u.progress?.total || 1)),
  });
  return (
    <SidebarMenuItem>
      <WithOffered
        // While it downloads or has failed, its words say where it stands.
        off={!u.toTake}
        side="inline-end"
        align="end"
        sideOffset={10}
        render={(card) => (
          <SidebarMenuButton
            data-update-item=""
            tooltip={words}
            tooltipOff={card}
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
        )}
      />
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
