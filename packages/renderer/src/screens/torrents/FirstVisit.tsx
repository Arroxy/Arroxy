// The Torrents page's first visit: two questions, each with an answer picked
// already, which Done ends for good.  Each pick is saved as it is made, as in
// Settings, so leaving without Done loses none.
import { type ReactNode, useId, useState } from "react";
import { column } from "@/components/page";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Setting, useStore } from "@/store";
import { unsaved, type Unsaved, unsavedToast } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { SHARE_BACK, type Sharing } from "@/view/torrents";
import { useEndsAsk } from "./ends";
import {
  FolderBox,
  kindOfSharing,
  kindsOfSharing,
  ruleOfKind,
  type SharingKind,
  USUAL,
} from "./parts";

/** A torrent setting as the core holds it, and the way to change it, which answers why it wasn't saved. */
export function useTorrentSetting<T>(key: string) {
  const s = useStore();
  const r: Setting | undefined = s.settings.find((q) => q.ref.key === `torrents.${key}`);
  const value = ((r?.spec as { readonly value?: unknown } | undefined)?.value ?? r?.shipped) as
    | T
    | undefined;
  return {
    /** Undefined until the settings are read. */
    read: r !== undefined,
    value,
    fixed: r?.managedBy !== undefined,
    save: (to: T): Promise<Unsaved | undefined> =>
      r === undefined
        ? Promise.resolve(undefined)
        : unsaved(s.edit([{ ref: r.ref, patch: { value: to } } as never])),
  };
}

/** What `rule` means, in a sentence. */
export function useSharingSays() {
  const x = useText();
  return (rule: Sharing): string => {
    if (rule._tag === "share_ever") return x.t("torrents.ask.everSays");
    if (rule._tag === "share_none") return x.t("torrents.ask.noneSays");
    const ratio = rule.ratio === undefined ? undefined : x.number(rule.ratio);
    const hours = rule.hours === undefined ? undefined : x.hours(rule.hours * 3_600_000);
    return ratio === undefined
      ? hours === undefined
        ? x.t("torrents.ask.everSays")
        : x.t("torrents.ask.backHours", { hours })
      : hours === undefined
        ? x.t("torrents.ask.backRatio", { ratio })
        : x.t("torrents.ask.backSays", { ratio, hours });
  };
}

export function FirstVisit({
  waiting,
}: {
  /** How many torrents wait to be asked about, which the questions come before. */
  waiting: number;
}) {
  const x = useText();
  const s = useStore();
  const says = useSharingSays();
  const title = useId();
  const asked = useTorrentSetting<boolean>("asked");
  const folder = useTorrentSetting<string>("folder");
  const sharing = useTorrentSetting<Sharing>("sharing");
  const [why, setWhy] = useState<{ readonly of: "folder" | "sharing"; readonly why: Unsaved }>();
  const rule = sharing.value ?? SHARE_BACK;
  // The person's own numbers stay where they look at the others and come back.
  const [back, setBack] = useState(rule._tag === "share_back" ? rule : SHARE_BACK);
  const ends = useEndsAsk();
  const share = async (to: SharingKind) => {
    setWhy(undefined);
    if (rule._tag === "share_back") setBack(rule);
    const value = ruleOfKind(to, back);
    // Some may run already, as an agent may have added them.
    const ref = { _tag: "setting", key: "torrents.sharing" };
    const no = await ends.inTurn([{ ref, patch: { value } }], () => sharing.save(value));
    if (no) setWhy({ of: "sharing", why: no });
  };
  return (
    <div className={cn("py-4", column)}>
      {ends.dialog}
      <section aria-labelledby={title} className="@container/ask rounded-lg border bg-card p-5">
        <h2 id={title} className="text-base font-semibold">
          {x.t("torrents.ask.title")}
        </h2>
        <p className="mt-1 max-w-[60ch] text-sm text-pretty text-muted-foreground">
          {x.t("torrents.ask.about")}
        </p>
        {waiting > 0 ? (
          <p role="status" className="mt-3 text-sm font-medium">
            {x.t("torrents.ask.waiting", { count: waiting })}
          </p>
        ) : null}
        <Question
          title={x.t("torrents.ask.folder")}
          says={x.t("torrents.ask.folderHint")}
          why={why?.of === "folder" ? why.why : undefined}
        >
          <FolderBox
            folder={folder.value ?? USUAL}
            title={x.t("torrents.ask.pick")}
            disabled={folder.fixed}
            save={folder.save}
            onRefused={(no) => setWhy(no && { of: "folder", why: no })}
          />
        </Question>
        <Question
          title={x.t("torrents.ask.after")}
          says={says(rule)}
          why={why?.of === "sharing" ? why.why : undefined}
          apart
        >
          <ToggleGroup
            value={[kindOfSharing(rule)]}
            onValueChange={(v) => v[0] && void share(v[0] as SharingKind)}
            variant="outline"
            spacing={0}
            disabled={sharing.fixed}
            aria-label={x.t("torrents.ask.after")}
            className="@max-md/ask:w-full @max-md/ask:flex-col @max-md/ask:items-stretch @max-md/ask:*:-mt-px @max-md/ask:*:rounded-none! @max-md/ask:*:border! @max-md/ask:*:first:rounded-t-md! @max-md/ask:*:last:rounded-b-md!"
          >
            {kindsOfSharing.map((k) => (
              <ToggleGroupItem key={k} value={k} className="px-3!">
                {x.t(`torrents.ask.${k}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Question>
        <div className="mt-5 flex items-center justify-between gap-3 border-t pt-4">
          <p className="text-xs text-pretty text-muted-foreground">{x.t("torrents.ask.more")}</p>
          <WorkingButton
            press={() => asked.save(true).then((no) => no && s.toast(unsavedToast(no)))}
          >
            {x.t("torrents.ask.done")}
          </WorkingButton>
        </div>
      </section>
    </div>
  );
}

function Question({
  title,
  says,
  why,
  apart = false,
  children,
}: {
  title: string;
  says: string;
  why: Unsaved | undefined;
  apart?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("mt-5 flex flex-col items-stretch gap-2", apart && "border-t pt-5")}>
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
      <p className="text-xs text-pretty text-muted-foreground" aria-live="polite">
        {says}
      </p>
      {why ? <UnsavedLine why={why} id={`${title}-unsaved`} /> : null}
    </div>
  );
}
