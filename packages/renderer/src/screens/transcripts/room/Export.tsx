// Taking the text along: what will be saved at one side, and in what form at
// the other.  A file's own form is the core's (`save_transcript`), so this shows
// what it says and not how each format writes it.
import { type ReactNode, useMemo, useState } from "react";
import { Copy, FileText, Share, Subtitles, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { ComingHere } from "@/screens/coming/ComingHere";
import { SaveWhole } from "../notes/SaveNote";
import { type Passage, useStoreNow } from "@/store";
import { useAct } from "@/view/action";
import { slotOf } from "@/view/slots";
import { offered, translationOf, useRoom } from "./room";

const DOCUMENTS = [
  ["text", "txt"],
  ["markdown", "md"],
] as const;
const SUBTITLES = [
  ["srt", "srt"],
  ["vtt", "vtt"],
  ["ass", "ass"],
  ["lrc", "lrc"],
] as const;
type Format = (typeof DOCUMENTS | typeof SUBTITLES)[number][0];
/** What is saved of a text with its translation under its lines. */
const WORDS = ["original", "translation", "both"] as const;
type Words = (typeof WORDS)[number];
/** How many paragraphs show what it will hold: enough to see it, however long it is. */
const SHOWN = 200;

export function Export() {
  const x = useText();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <Share aria-hidden />
        {x.t("text.export.button")}
      </DialogTrigger>
      <DialogContent className="max-h-[min(40rem,calc(100dvh-2rem))] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {open ? <Body done={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ done }: { done: () => void }) {
  const x = useText();
  const act = useAct();
  const now = useStoreNow();
  const { file, shown, passages, whole, lines, under, underRead } = useRoom();
  const [kind, setKind] = useState<"document" | "subtitles">("document");
  const [format, setFormat] = useState<Format>("text");
  const [times, setTimes] = useState(false);
  const save = offered(file, "save_transcript");
  const slot = save && slotOf(save, "format");
  // The translation that stands under the lines, once there is a whole one.
  const into =
    under !== undefined && underRead && translationOf(file, shown, under) ? under : undefined;
  const [words, setWords] = useState<Words>("both");
  // A line of LRC has no room for its translation.
  const holds = format === "lrc" ? (["original", "translation"] as const) : WORDS;
  const said: Words =
    into === undefined ? "original" : (holds.find((w) => w === words) ?? "original");
  // Markdown has them always.
  const timed = format === "markdown" || times;
  const textual = (ps: ReadonlyArray<Passage>) =>
    ps
      .flatMap((p) => {
        const its = (p.lines ?? []).flatMap((l) => l.under ?? []).join(" ");
        const both = [
          ...(said === "translation" ? [] : [p.text]),
          ...(said === "original" ? [] : [its]),
        ]
          .filter((t) => t !== "")
          .join("\n");
        return both === "" ? [] : [timed ? `[${x.moment(p.at)}] ${both}` : both];
      })
      .join("\n\n");
  const asLines = (ls: typeof lines) =>
    ls
      .flatMap((l) => {
        const own = said === "translation" ? l.under : l.text;
        const below = said === "both" && l.under !== undefined ? `\n      ${l.under}` : "";
        return own === undefined || own.trim() === "" ? [] : [`${x.moment(l.at)}  ${own}${below}`];
      })
      .join("\n");
  const looks = useMemo(
    () =>
      kind === "document" ? textual(passages.slice(0, SHOWN)) : asLines(lines.slice(0, SHOWN)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `textual` and `asLines` stand for `timed` and `said`
    [kind, timed, said, passages, lines],
  );
  // What the preview shows: the text or its translation, and what stands under it.
  const its = said === "translation" ? translationOf(file, shown, into)! : shown;
  const below = said === "both" ? into : undefined;
  const untranslated = (said === "both" ? translationOf(file, shown, into) : its)?.untranslated;
  const copy = async () => {
    const ok = await navigator.clipboard
      ?.writeText(kind === "document" ? textual(passages) : asLines(lines))
      .then(
        () => true,
        () => false,
      );
    now().toast({ key: ok ? "details.transcript.copied" : "details.transcript.notCopied" });
  };
  const saveAs = async () => {
    if (save === undefined || slot === undefined) return;
    const beside = slot.at.slice(0, -1);
    const r = await act(save, [
      { at: slot.at, value: format === "text" && times ? "timed_text" : format },
      ...(its.current
        ? []
        : [{ at: [...beside, "which"], value: { source: its.source, language: its.language } }]),
      ...(below === undefined ? [] : [{ at: [...beside, "under"], value: below }]),
    ]);
    const path = (r?.results ?? [])
      .flatMap((k) => k.notices)
      .flatMap((n) =>
        n.code === "file_saved" ? [(n.params as { readonly path: string }).path] : [],
      )[0];
    if (path === undefined) return;
    done();
    now().toast({
      key: "details.transcript.saved",
      values: { name: path.split(/[\\/]/).at(-1)! },
      actions: [{ code: "show_folder", message: "", params: { path } }],
    });
  };
  const formats = kind === "document" ? DOCUMENTS : SUBTITLES;
  return (
    <div className="grid min-h-0 grid-rows-[minmax(8rem,1fr)_auto] overflow-y-auto sm:grid-cols-[minmax(0,1fr)_17rem] sm:grid-rows-1">
      {/* The edge is the window's, whichever way the text runs. */}
      <div className="flex min-h-0 border-b sm:border-e sm:border-b-0">
        <pre
          lang={said === "translation" ? into : shown.language}
          dir="auto"
          tabIndex={0}
          aria-label={x.t("text.export.looks")}
          className="max-h-[40dvh] min-w-0 flex-1 overflow-y-auto p-4 pt-12 font-sans text-sm leading-6 whitespace-pre-wrap select-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:max-h-[36rem] sm:pt-4"
        >
          {looks}
        </pre>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <DialogHeader>
          <DialogTitle>{x.t("text.export.title")}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2">
          <ToggleGroup
            aria-label={x.t("text.export.kind")}
            value={[kind]}
            onValueChange={([to]) => {
              if (to === undefined) return;
              setKind(to as typeof kind);
              setFormat(to === "document" ? "text" : "srt");
            }}
            className="col-span-2 grid w-full grid-cols-2 gap-2"
          >
            <Tile value="document" icon={<FileText aria-hidden />}>
              {x.t("text.export.document")}
            </Tile>
            <Tile value="subtitles" icon={<Subtitles aria-hidden />}>
              {x.t("text.export.subtitles")}
            </Tile>
          </ToggleGroup>
          <ComingHere id="studio" className="flex">
            <Look icon={<Video aria-hidden />}>{x.t("text.export.video")}</Look>
          </ComingHere>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <ToggleGroup
            aria-label={x.t("text.export.format")}
            value={[format]}
            onValueChange={([to]) => to !== undefined && setFormat(to as Format)}
            className="col-span-2 grid w-full grid-cols-2 gap-2"
          >
            {formats.map(([f, ending]) => (
              <Tile key={f} value={f} ending={ending}>
                {x.t(`details.transcript.format.${f}`)}
              </Tile>
            ))}
          </ToggleGroup>
          {kind === "document"
            ? (["Word", "PDF"] as const).map((name) => (
                <ComingHere key={name} id="documents" className="flex">
                  <Look ending={name === "Word" ? "docx" : "pdf"}>{name}</Look>
                </ComingHere>
              ))
            : null}
        </div>
        {into === undefined ? null : (
          <ToggleGroup
            variant="outline"
            size="sm"
            aria-label={x.t("text.export.words")}
            value={[said]}
            onValueChange={([to]) => to !== undefined && setWords(to as Words)}
            className="w-full"
          >
            {holds.map((w) => (
              <ToggleGroupItem key={w} value={w} className="min-w-0 flex-auto">
                <span className="truncate">
                  {w === "translation" ? x.name.language(into) : x.t(`text.export.${w}`)}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        {untranslated === undefined ? null : (
          <p className="text-xs text-muted-foreground">
            {x.t("text.translate.some", { count: untranslated })}
          </p>
        )}
        {format === "text" ? (
          <Label row className="justify-between">
            {x.t("text.export.times")}
            <Switch checked={times} onCheckedChange={setTimes} />
          </Label>
        ) : null}
        <div className="mt-auto flex flex-col items-start">
          <SaveWhole text={its} under={below} done={done} />
        </div>
        <div className="flex gap-2">
          {/* It takes all of the text, which one of hours has only once it is read. */}
          <Button
            variant="outline"
            disabled={!whole}
            focusableWhenDisabled
            aria-busy={!whole || undefined}
            title={whole ? undefined : x.t("text.reading")}
            onClick={() => void copy()}
          >
            {whole ? <Copy aria-hidden /> : <Spinner aria-hidden />}
            {x.t("text.copy")}
          </Button>
          <Button className="flex-1" disabled={slot === undefined} onClick={() => void saveAs()}>
            {x.t("text.export.save")}
          </Button>
        </div>
        {slot === undefined ? (
          <p className="text-xs text-muted-foreground">{x.t("text.export.copyOnly")}</p>
        ) : null}
      </div>
    </div>
  );
}

const tile =
  "flex h-auto min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-lg border px-2 py-1.5 text-xs font-medium";
type Drawn = { icon?: ReactNode; ending?: string; children: ReactNode };
const inTile = ({ icon, ending, children }: Drawn) => (
  <>
    {icon}
    {children}
    {ending === undefined ? null : (
      <span dir="ltr" className="font-normal text-muted-foreground">
        .{ending}
      </span>
    )}
  </>
);
const Tile = ({ value, ...rest }: Drawn & { value: string }) => (
  <ToggleGroupItem
    value={value}
    className={`${tile} aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary`}
  >
    {inTile(rest)}
  </ToggleGroupItem>
);
/** As a tile looks, for one still to come. */
const Look = (drawn: Drawn) => <span className={tile}>{inTile(drawn)}</span>;
