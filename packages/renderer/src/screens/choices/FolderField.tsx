// The Folder choice's field: one field for every folder pick, which
// shows the folder this layer sets, or what the layers below give, and
// opens "Save to": the usual places the core serves, each with its folder on
// the core's computer, then Custom…, which opens the computer's own chooser
// where the client runs on that computer and asks for a typed path where it
// doesn't (`usePick`), then Ask, as every choice's select offers it.
import { Result } from "effect";
import { Layer } from "@arroxy/contract/choices";
import { decodeStrict } from "@arroxy/contract/decode";
import { useRef, useState } from "react";
import {
  Clapperboard,
  Download,
  FileText,
  Folder,
  FolderOpen,
  House,
  Image,
  MessageCircleQuestion,
  Monitor,
  Music,
  type LucideIcon,
} from "lucide-react";
import { parsePlace } from "@arroxy/contract/base";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { PathEnd } from "@/components/coded";
import { usePick } from "@/view/pick";
import { asPlace } from "@/view/places";
import { bareWords, valueText } from "@/view/value";

// A place this window has no icon for, which a newer core may serve, gets the
// plain folder.
const icons: { readonly [place: string]: LucideIcon } = {
  downloads: Download,
  music: Music,
  videos: Clapperboard,
  desktop: Monitor,
  documents: FileText,
  pictures: Image,
  home: House,
};

// The order Save to lists them in, whatever order the core serves; a place
// this list lacks follows. Home is the path `~`, which the core user's own
// computer resolves.
const order = ["downloads", "music", "videos", "desktop", "documents", "pictures"];
const home = "~";

/**
 * The places Save to lists, in its order, from those the core serves: its
 * usual ones first, then any other it serves, then Home, where the core
 * serves every usual one. A core that leaves some out, as Arroxy's Flatpak
 * does, can write only the ones it serves. Each is a list's name;
 * `placeValue` is the folder value it picks.
 */
export const folderPlaces = (served: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...order.filter((p) => served.includes(p)),
  ...served.filter((p) => !order.includes(p)),
  ...(order.every((p) => served.includes(p)) ? ["home"] : []),
];
/** The folder value a place of `folderPlaces` picks: its name, Home's path. */
export const placeValue = (place: string): string => (place === "home" ? home : place);
/** A place's icon in Save to. */
export const placeIcon = (place: string): LucideIcon => icons[place] ?? Folder;

/**
 * Opens the computer's chooser on `value`'s folder, or the typed dialog where
 * the window can't (`usePick`), and gives `onChange` the folder picked: a
 * place where the path is one, else the path. A path the contract refuses is
 * said in the dialog, still open.
 */
export function useFolderChooser(): (
  value: string | undefined,
  onChange: (folder: string) => void,
) => void {
  const x = useText();
  const pick = usePick();
  return (value, onChange) => {
    const here = value === undefined ? undefined : parsePlace(value);
    // A place with folders under it opens at them, in the place's folder's own separators.
    const placed = here === undefined ? undefined : x.name.placeFolder(here.place);
    const sep = placed?.includes("\\") ? "\\" : "/";
    const at =
      value === undefined || value === "ask"
        ? undefined
        : here === undefined
          ? value
          : placed === undefined
            ? undefined
            : [placed.replace(/[\\/]+$/, ""), ...here.under].join(sep);
    void pick("folder", x.t("folder.saveTo"), {
      ...(at === undefined ? {} : { at }),
      use: async (path) => {
        const refused = decodeStrict(Layer, { folder: path });
        const problems =
          Result.isFailure(refused) && "problems" in refused.failure
            ? refused.failure.problems
            : [];
        if (problems.length > 0)
          return { unsaved: { lines: problems.map((k) => ({ ...k, kind: "problem" as const })) } };
        const folder = asPlace(path, x.name.places, x.name.placeFolder) ?? path;
        onChange(folder);
        return { done: folder };
      },
    });
  };
}

/**
 * `value`: the folder this layer sets, if any; `inherited`: the folder the
 * layers below give while it sets none. `onChange` hears a place's name, such
 * as `videos`, or the path the chooser or the typed dialog gave.
 */
export function FolderField({
  label,
  describedBy,
  className,
  value,
  inherited,
  onChange,
}: {
  label: string;
  describedBy: string;
  /** Its width, which the row it is in sets. */
  className?: string;
  value: string | undefined;
  inherited: string | undefined;
  onChange: (folder: string) => void;
}) {
  const x = useText();
  const choose_ = useFolderChooser();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const here = value === undefined ? undefined : parsePlace(value);
  // A place alone, or Home, is one of the list's; a place with folders under
  // it, or another path, is Custom….
  const chosen =
    value === home
      ? "home"
      : here !== undefined && here.under.length === 0
        ? here.place
        : undefined;
  const custom = value !== undefined && value !== "ask" && chosen === undefined;
  const saveTo = x.t("folder.saveTo");
  // The folder as the field reads it: a path or a place's served folder in
  // the code font, left to right; a place with folders under it and `ask`
  // in words.
  const folderText = (folder: string): { readonly text: string; readonly mono: boolean } => {
    const place = parsePlace(folder);
    const at =
      place !== undefined && place.under.length === 0 ? x.name.placeFolder(place.place) : undefined;
    if (at !== undefined) return { text: at, mono: true };
    if (place === undefined && folder !== "ask") return { text: folder, mono: true };
    return { text: valueText(bareWords(x), "folder", folder), mono: false };
  };
  const shown =
    value !== undefined
      ? folderText(value)
      : inherited !== undefined
        ? folderText(inherited)
        : { text: x.t("choices.automatic"), mono: false };
  const text = shown.text === "" ? x.t("folder.placeholder") : shown.text;
  const placeName = (place: string) => x.name.place(place);
  const choose = (folder: string) => {
    onChange(folder);
    setOpen(false);
  };
  const chooser = () => {
    setOpen(false);
    // The dialog gives focus back to what had it when it opened, and the
    // button that was pressed here is about to go.
    trigger.current?.focus();
    choose_(value, onChange);
  };
  const places = folderPlaces(x.name.places);
  const tile = "h-9 min-w-0 justify-start gap-2 rounded-lg px-2.5 font-normal whitespace-nowrap";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            ref={trigger}
            data-control
            variant="outline"
            aria-label={`${label}: ${shown.mono ? x.name.homeShort(text) : text}. ${x.t("folder.choose")}`}
            aria-describedby={describedBy}
            className={cn(
              "h-7 min-w-0 justify-start gap-2 rounded-md border-field bg-transparent px-3 font-normal dark:bg-input/30",
              className,
            )}
          />
        }
      >
        {shown.mono ? (
          <PathEnd path={text} className="flex-1 text-xs" />
        ) : (
          <bdi className="min-w-0 flex-1 truncate text-start text-sm">{text}</bdi>
        )}
        <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" capped className="w-[min(34rem,calc(100vw-2rem))] gap-2 p-3">
        <PopoverTitle className="text-xs font-medium text-muted-foreground">{saveTo}</PopoverTitle>
        <div
          role="group"
          aria-label={saveTo}
          className="-mx-1 grid min-h-0 grid-cols-2 gap-1.5 overflow-y-auto px-1 py-1"
        >
          {places.map((place) => {
            const Icon = placeIcon(place);
            const at = place === "home" ? home : x.name.placeFolder(place);
            return (
              <Button
                key={place}
                variant="outline"
                aria-pressed={chosen === place}
                onClick={() => choose(placeValue(place))}
                className={cn(tile, chosen === place && "border-primary bg-primary/10")}
              >
                <Icon aria-hidden />
                <span className="font-medium">{placeName(place)}</span>
                {at === undefined ? null : (
                  <PathEnd path={at} className="ms-auto text-xs text-muted-foreground" />
                )}
              </Button>
            );
          })}
        </div>
        <Button
          variant="outline"
          aria-pressed={custom}
          onClick={chooser}
          className={cn(tile, "w-full", custom && "border-primary bg-primary/10")}
        >
          <FolderOpen aria-hidden />
          <span className="font-medium">{x.t("folder.custom")}</span>
          {custom && shown.mono ? (
            <PathEnd path={text} className="ms-auto text-xs text-muted-foreground" />
          ) : custom ? (
            <bdi title={text} className="ms-auto min-w-0 truncate text-xs text-muted-foreground">
              {text}
            </bdi>
          ) : null}
        </Button>
        <Button
          variant="outline"
          aria-pressed={value === "ask"}
          onClick={() => choose("ask")}
          className={cn(tile, "w-full", value === "ask" && "border-primary bg-primary/10")}
        >
          <MessageCircleQuestion aria-hidden />
          <span className="font-medium">{valueText(bareWords(x), "folder", "ask")}</span>
        </Button>
      </PopoverContent>
    </Popover>
  );
}
