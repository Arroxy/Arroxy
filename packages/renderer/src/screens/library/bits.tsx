// What the Library's pictures, rows and details share: an item's picture
// with how long it is or how much it holds in its corner, and the words an
// entry's lines say.
import {
  BookOpen,
  CloudOff,
  File,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  type LucideIcon,
  Music,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type LibraryItem, type OwnFolder, useStoreNow } from "@/store";
import { useAct } from "@/view/action";
import { useGoing } from "@/view/libraryTrash";
import { offers } from "@/view/ownFolders";
import { arrivedOf, isAway, isList, makerOf, sortOf, wordOf } from "@/view/libraryEntries";

/**
 * The picture the core serves for an item, once it has one; one shown is kept while its owner is.
 * One scrolled away stops waiting, since the core may have to make it from a file.
 */
function usePicture(item: { readonly site: string; readonly id: string }): string | undefined {
  const { thumbnail } = useStoreNow()();
  const key = `${item.site} ${item.id}`;
  const [url, setUrl] = useState<{ readonly of: string; readonly url: string }>();
  useEffect(() => {
    const gone = new AbortController();
    // By its key alone: a record's ref has a tag of its own.
    void thumbnail({ site: item.site, id: item.id }, gone.signal).then((u) => {
      if (!gone.signal.aborted && u) setUrl({ of: key, url: u });
    });
    return () => gone.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `item`
  }, [key, thumbnail]);
  return url?.of === key ? url.url : undefined;
}

// What has no picture of its own, by its chip: a quiet tile with its icon.
const plain: Readonly<Record<string, LucideIcon>> = {
  documents: FileText,
  files: File,
  books: BookOpen,
};

/** Whether an item's picture is a quiet tile with an icon until the core has one. */
export const isPlain = (i: LibraryItem) => plain[i.library?.chip ?? ""] !== undefined;

/**
 * An item's picture, over a tint from its id until the core has one, a
 * document's or a file's a quiet tile with its icon. `corner`: what its
 * bottom end corner says, which gives way to buttons there under the pointer
 * with `cornerYields`. Decoration: the words beside it name the item.
 */
export function Picture({
  item,
  chip,
  corner,
  cornerYields = false,
  dim = false,
  className,
}: {
  item: { readonly site: string; readonly id: string };
  chip: string | undefined;
  corner?: string | undefined;
  cornerYields?: boolean;
  /** Its files aren't there to open. */
  dim?: boolean;
  className?: string;
}) {
  const url = usePicture(item);
  const hue = [...item.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const Plain = plain[chip ?? ""];
  const Icon = Plain ?? (chip === "music" ? Music : chip === "pictures" ? ImageIcon : undefined);
  return (
    <div
      aria-hidden
      data-picture
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-md",
        Plain && !url && "bg-muted",
        className,
      )}
      {...(Plain
        ? {}
        : {
            style: {
              background: `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`,
            },
          })}
    >
      {Icon ? (
        <Icon
          className={cn("size-1/4 max-h-8", Plain ? "text-muted-foreground" : "text-white/85")}
        />
      ) : null}
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
      {/* Paler, never see-through: the page's ground over it, as the words beside it say why. */}
      {dim ? <span className="absolute inset-0 bg-background/55" /> : null}
      {corner ? (
        <span
          className={cn(
            "absolute end-1 bottom-1 rounded-sm bg-black/70 px-1 text-xs text-white tabular-nums",
            cornerYields && "group-hover:opacity-0 group-focus-visible:opacity-0",
          )}
        >
          {corner}
        </span>
      ) : null}
    </div>
  );
}

/** One thing an entry's line says; `strong`, one the person may want to act on. */
export type Said = { readonly text: string; readonly strong?: true; readonly icon?: LucideIcon };

/** The words the Library says of an item. */
export function useItemWords() {
  const x = useText();
  const going = useGoing();
  const count = (i: LibraryItem, n: number) => x.t("library.things", { count: n, word: wordOf(i) });
  /** What the picture's corner says: how much a list holds, how long it plays, or how large it is. */
  const corner = (i: LibraryItem): string | undefined => {
    if (isList(i)) {
      const { have, all } = arrivedOf(i);
      return have < all
        ? x.t("library.ofAll", { count: x.number(have), total: x.number(all) })
        : count(i, have);
    }
    const l = i.library;
    if (l?.length !== undefined) return x.length(l.length);
    return l?.size ? x.bytes(l.size) : undefined;
  };
  /** Why its files, or some of a list's, aren't there, or that they are on their way out; none while all are. */
  const away = (i: LibraryItem): Said | undefined => {
    if (going(i.ref)) return { strong: true, icon: Trash2, text: x.t("library.trash.going") };
    const { notFound = 0, offline = 0, drive } = i.library ?? {};
    const all = isAway(i);
    if (offline > 0)
      return {
        strong: true,
        text: all
          ? drive === undefined
            ? x.t("done.result.offline")
            : x.t("library.onDrive", { drive })
          : x.t(drive === undefined ? "library.someOffline" : "library.someOnDrive", {
              count: offline,
              drive,
            }),
      };
    if (notFound > 0)
      return {
        strong: true,
        text: isList(i)
          ? x.t("library.someNotFound", { count: notFound })
          : x.t("library.notFound"),
      };
    return undefined;
  };
  const day = (iso: string) => {
    const at = new Date(iso);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return at >= midnight ? x.t("library.today") : x.day(iso);
  };
  const sort = (i: LibraryItem) => x.t(`library.sort.${sortOf(i)}`);
  /**
   * What an entry stands out by: that it was taken out, unless `out` is
   * false, where everything shown is; then what is wrong with its files,
   * that it is gone at its site, or what of a list didn't arrive. `alone`:
   * whether that leaves no room for what it is.
   */
  const standing = (i: LibraryItem, out = true) => {
    const l = i.library;
    const found: Said[] =
      out && (l?.shown === "taken_out" || l?.shown === "inside_taken_out")
        ? [{ text: x.t("library.takenOut"), strong: true }]
        : [];
    const wrong = away(i);
    if (wrong) return { said: [...found, wrong], alone: true, found };
    if (i.gone) {
      const gone = x.t("library.goneFrom", { site: x.name.site(i.ref.site) });
      return { said: [...found, { text: gone, icon: CloudOff }], alone: true, found };
    }
    const lacks: Said[] = !isList(i)
      ? []
      : ([
          ...(l?.missing
            ? [{ text: x.t("library.missing", { count: l.missing }), strong: true }]
            : []),
          ...(l?.coming ? [{ text: x.t("library.coming", { count: l.coming }) }] : []),
        ] as Said[]);
    return { said: [...found, ...lacks], alone: false, found, lacks };
  };
  /** An entry's second line: what it stands out by, else what it is, who made it and when it came. */
  const line = (i: LibraryItem, out = true): ReadonlyArray<Said> => {
    const { said, alone, found, lacks = [] } = standing(i, out);
    if (alone) return said;
    const l = i.library;
    const by = makerOf(i);
    if (isList(i))
      return [
        ...found,
        { text: sort(i) },
        ...(lacks.length > 0 ? lacks : by ? [{ text: by }] : []),
      ];
    return [
      ...found,
      { text: by && l?.chip !== "documents" && l?.chip !== "files" ? by : sort(i) },
      ...(l === undefined ? [] : [{ text: day(l.newest) }]),
    ];
  };
  return { corner, line, standing, sort, away, count, day };
}

/** An entry's second line, its parts apart by a dot. */
export function SaidLine({ parts }: { parts: ReadonlyArray<Said> }) {
  return (
    <>
      {parts.map((p, n): ReactNode => (
        <span key={p.text} className={cn(p.strong && "font-medium text-foreground")}>
          {n > 0 ? <span className="font-normal text-muted-foreground"> · </span> : null}
          {p.icon ? <p.icon aria-hidden className="me-1 inline size-3.5 align-[-0.15em]" /> : null}
          <bdi>{p.text}</bdi>
        </span>
      ))}
    </>
  );
}

/** The mark before a list's name, which tells it from a single thing. */
export const ListMark = () => (
  <Layers aria-hidden className="me-1 inline size-3.5 shrink-0 align-[-0.15em]" />
);

/** What makes a course of a folder of the person's own, where the core offers that. */
export function MakeCourse({ folder, size }: { folder: OwnFolder; size: "xs" | "sm" }) {
  const x = useText();
  const act = useAct();
  const make = offers(folder, "make_course");
  return make === undefined ? null : (
    <Button size={size} variant="outline" onClick={() => void act(make)}>
      <GraduationCap aria-hidden />
      {x.t("library.folders.makeCourse")}
    </Button>
  );
}
