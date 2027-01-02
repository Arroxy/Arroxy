// What the questions of the first visit and the window that adds a torrent share.
import { ChevronDown } from "lucide-react";
import { PathEnd } from "@/components/coded";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { usePick } from "@/view/pick";
import type { Unsaved } from "@/view/refused";
import { SHARE_BACK, type Sharing } from "@/view/torrents";
import { folderName } from "@/view/value";
import { parsePlace } from "@arroxy/contract/base";

/** Where torrents go until the person picks another folder (the core's own). */
export const USUAL = "downloads/Torrents";

/** What happens after the download, as a person picks it: the two numbers of the first are in Settings. */
export const sharingKinds = { back: "share_back", ever: "share_ever", none: "share_none" } as const;
export type SharingKind = keyof typeof sharingKinds;
export const kindsOfSharing = Object.keys(sharingKinds) as ReadonlyArray<SharingKind>;
export const kindOfSharing = (rule: Sharing): SharingKind =>
  kindsOfSharing.find((k) => sharingKinds[k] === rule._tag) ?? "back";
/** The rule of `kind`; `back`: the numbers of the one that ends by itself. */
export const ruleOfKind = (kind: SharingKind, back: Sharing = SHARE_BACK): Sharing =>
  kind === "back" ? back : ({ _tag: sharingKinds[kind] } as Sharing);

/** The numbers of a rule that ends by itself: those Settings has, where that is its rule. */
export const backOf = (usual: Sharing): Sharing =>
  usual._tag === "share_back" ? usual : SHARE_BACK;

/** A folder, and the button that picks another; `save` takes the one picked and answers why it can't, where it can't. */
export function FolderBox({
  folder,
  title,
  disabled = false,
  save,
  onRefused,
}: {
  folder: string;
  title: string;
  disabled?: boolean;
  save: (to: string) => Promise<Unsaved | undefined>;
  onRefused: (why: Unsaved | undefined) => void;
}) {
  const x = useText();
  const pick = usePick();
  const change = () => {
    onRefused(undefined);
    void pick("folder", title, {
      use: async (to) => {
        const no = await save(to);
        return no ? { unsaved: no } : { done: to };
      },
    }).then((r) => r && "unsaved" in r && onRefused(r.unsaved));
  };
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-field bg-background px-2.5 text-sm">
        {parsePlace(folder) === undefined ? (
          <PathEnd path={folder} className="min-w-0 flex-1" />
        ) : (
          <span className="truncate" title={folderName(x, folder)}>
            {folderName(x, folder)}
          </span>
        )}
      </div>
      <Button variant="outline" disabled={disabled} onClick={change}>
        {x.t("torrents.ask.change")}
      </Button>
    </div>
  );
}

/** A field that picks one of a few. */
export function OneOf<K extends string>({
  label,
  value,
  options,
  small = false,
  onPick,
}: {
  label: string;
  value: K;
  /** In a dense row. */
  small?: boolean;
  options: ReadonlyArray<{ readonly key: K; readonly label: string }>;
  onPick: (to: K) => void;
}) {
  const shown = options.find((o) => o.key === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size={small ? "xs" : "default"}
            aria-label={`${label}: ${shown}`}
            className="w-full justify-between gap-2 rounded-md border-field font-normal"
          />
        }
      >
        <span className="truncate">{shown}</span>
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onPick(v as K)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.key} closeOnClick value={o.key}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
