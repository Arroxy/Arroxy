// A row's control: a menu, a field, or a panel opened from the value where
// setting it takes more than a menu. It draws a `Line` (view/choiceEditor.ts)
// and never asks whose value the row writes.
import { ChevronDown } from "lucide-react";
import {
  AudioLines,
  Captions,
  Clapperboard,
  Download,
  File,
  FileText,
  Image,
  Images,
  type LucideIcon,
  ScrollText,
} from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Line, Option } from "@/view/choiceEditor";
import { exactTracks, typedValue } from "@/view/choices";
import { SeveralField, TemplateField } from "./fields";
import { FolderField } from "./FolderField";
import { LanguageField } from "./LanguageField";
import { kindText } from "./layerColors";
import { RangeField } from "./RangeField";
import type { NamePiece } from "./words";

// As wide as its row gives every control, so their edges line up.
const width = "w-auto min-w-0 flex-1";

/** The icon each kind of download carries in the What to download menu. */
const kindIcons: Readonly<Record<string, LucideIcon>> = {
  as_served: Download,
  video: Clapperboard,
  audio: AudioLines,
  picture: Image,
  images: Images,
  documents: FileText,
  files: File,
  subtitles: Captions,
  transcript: ScrollText,
};

type Props = {
  line: Line;
  /** The ids of what the row says about its value. */
  describedBy: string;
  /** The file name these choices make, as `plan` renders it, shown under its pattern. */
  name: ReadonlyArray<NamePiece> | undefined;
  /** The languages the link's tracks have, listed after the window's own. */
  site: ReadonlyArray<string> | undefined;
};

export function ChoiceControl(props: Props) {
  const { line, describedBy } = props;
  const { def } = line;
  if (def.key === "folder")
    return (
      <FolderField
        label={line.label}
        describedBy={describedBy}
        className={width}
        value={typeof line.picked === "string" ? line.picked : undefined}
        inherited={typeof line.inherited === "string" ? line.inherited : undefined}
        onChange={line.set}
      />
    );
  if (def.control === "text") return <TextControl {...props} />;
  if (def.control === "select" || def.control === "switch" || def.control === "buttons")
    return <MenuControl {...props} />;
  return <PanelControl {...props} />;
}

/** What a choice's own field reads of its row, and how it writes it. */
export type FieldLine = Pick<
  Line,
  "key" | "def" | "label" | "text" | "value" | "picked" | "inherited" | "open" | "invalid" | "set"
> & { readonly options: ReadonlyArray<Pick<Option, "value" | "text">> };

/** A choice typed as text. */
export function TextControl({
  line,
  describedBy,
}: {
  line: FieldLine;
  describedBy: string | undefined;
}) {
  // What the person types stays as typed until they leave the field, where the
  // value it gives reads another way, such as "cats, " on the way to "cats, dogs".
  const [typing, setTyping] = useState<{ text: string; held: unknown }>();
  const valueOf = (t: { text: string; held: unknown }) =>
    typedValue(line.key, t.text, t.held, line.inherited);
  const stands =
    typing !== undefined && JSON.stringify(valueOf(typing)) === JSON.stringify(line.picked);
  return (
    <Input
      data-control
      className={cn("h-7 text-sm", width)}
      dir="ltr"
      aria-label={line.label}
      aria-describedby={describedBy}
      value={stands ? typing.text : line.picked === undefined ? "" : line.text}
      placeholder={line.text}
      onChange={(e) => {
        const next = { text: e.target.value, held: stands ? typing.held : line.picked };
        setTyping(next);
        line.set(valueOf(next));
      }}
      onBlur={() => setTyping(undefined)}
    />
  );
}

function MenuControl({ line, describedBy }: Props) {
  const { unset, options } = line;
  return (
    <Select
      value={line.picked === undefined ? (unset ? "" : "null") : JSON.stringify(line.picked)}
      onValueChange={(v) => line.set(v ? JSON.parse(v as string) : undefined)}
      items={[
        { value: "", label: line.text },
        ...options.map((o) => ({ value: JSON.stringify(o.value), label: o.text })),
      ]}
    >
      <SelectTrigger
        data-control
        size="sm"
        className={cn(width, "data-placeholder:text-foreground")}
        aria-label={line.label}
        aria-describedby={describedBy}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {/* Whose value applies while none is set here, the value quiet at the row's end, then a
            line before the values to set. */}
        {unset ? (
          <>
            <SelectItem value="" label={unset.label} aria-label={unset.label}>
              <span className={kindText[unset.tone]}>{unset.tag}</span>
              {unset.text === undefined ? null : (
                <span className="ms-auto ps-6 text-muted-foreground">{unset.text}</span>
              )}
            </SelectItem>
            <SelectSeparator />
          </>
        ) : null}
        {options.map((o) => (
          <OptionItem key={JSON.stringify(o.value)} option={o} kind={line.key === "kind"} />
        ))}
      </SelectContent>
    </Select>
  );
}

/** A value in the menu: its words, and under them what it makes, which is the item's description, so its name stays the value's words. */
function OptionItem({ option, kind }: { option: Option; kind: boolean }) {
  const x = useText();
  const id = useId();
  const Icon = kind && typeof option.value === "string" ? kindIcons[option.value] : undefined;
  return (
    <SelectItem
      value={JSON.stringify(option.value)}
      label={option.text}
      aria-describedby={option.hint ? id : undefined}
    >
      {Icon ? <Icon className="size-4 shrink-0 text-primary" aria-hidden /> : null}
      {option.hint ? (
        <span className="flex flex-col py-0.5">
          <span>{option.text}</span>
          <span id={id} aria-hidden className="text-xs text-muted-foreground">
            {option.hint}
          </span>
        </span>
      ) : (
        option.text
      )}
      {option.suggested ? (
        <span className="ms-2 text-xs text-muted-foreground">{x.t("question.suggested")}</span>
      ) : null}
    </SelectItem>
  );
}

const listOf = (v: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(v) ? v.filter((e): e is string => typeof e === "string") : undefined;

/** A value that takes more than a menu, on one line until it is opened. */
function PanelControl({ line, describedBy, name, site }: Props) {
  const { def, label } = line;
  const named = def.control === "name";
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            data-control
            variant="outline"
            className={cn(
              "h-7 justify-between gap-1.5 rounded-md border-field bg-transparent px-3 font-normal dark:bg-input/30",
              width,
            )}
            aria-label={`${label}: ${line.text}`}
            aria-describedby={describedBy}
          />
        }
      >
        <bdi className="min-w-0 truncate">{line.text}</bdi>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        capped
        className={cn(
          "gap-3 overflow-y-auto p-3",
          named ? "w-[min(30rem,calc(100vw-2rem))]" : "w-[min(24rem,calc(100vw-2rem))]",
        )}
      >
        <PopoverTitle className="text-sm">{label}</PopoverTitle>
        <ChoicePanel line={line} describedBy={describedBy} name={name} site={site} />
      </PopoverContent>
    </Popover>
  );
}

/** What such a value opens: its hint and its field, wherever they stand. */
export function ChoicePanel({
  line,
  describedBy = "",
  name,
  site,
}: {
  line: FieldLine;
  describedBy?: string | undefined;
  name?: ReadonlyArray<NamePiece> | undefined;
  site?: ReadonlyArray<string> | undefined;
}) {
  const x = useText();
  const { def, label, picked, inherited, set } = line;
  const hint = x.t(`choices.panelHint.${def.key}`, { defaultValue: "" });
  return (
    <>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {line.open && (def.control === "several" || def.control === "languages") ? (
        <p className="text-xs text-muted-foreground">
          {x.t("choices.tickInstead", { value: line.text })}
        </p>
      ) : null}
      {def.control === "name" ? (
        <TemplateField
          label={label}
          describedBy={describedBy}
          value={typeof picked === "string" ? picked : ""}
          inherited={typeof inherited === "string" ? inherited : undefined}
          invalid={line.invalid}
          name={def.key === "names.item" ? name : undefined}
          set={set}
        />
      ) : def.control === "range" && def.range ? (
        <RangeField
          label={label}
          describedBy={describedBy}
          range={def.range}
          value={picked}
          inherited={inherited}
          set={set}
        />
      ) : def.control === "several" ? (
        // Unset, the boxes show what applies; a tick sets this layer's own list.
        <SeveralField
          choice={def.key}
          label={label}
          describedBy={describedBy}
          values={listOf(def.values)!}
          picked={line.open ? [] : (listOf(picked ?? inherited) ?? def.unsetReads ?? [])}
          set={set}
        />
      ) : (
        <>
          {def.control === "subtitles" ? <SubtitlesModes line={line} /> : null}
          <LanguageField
            label={label}
            describedBy={describedBy}
            picked={listOf(picked ?? inherited) ?? []}
            site={site}
            // No language left is no subtitles, where the download can go without them.
            set={(v) =>
              set(v ?? line.options.find((o) => Array.isArray(o.value) && !o.value.length)?.value)
            }
          />
        </>
      )}
    </>
  );
}

/** Off, the download's language or Ask, over the languages to pick instead. */
function SubtitlesModes({ line }: { line: FieldLine }) {
  const x = useText();
  const code = (v: unknown) => (v === "off" ? "[]" : JSON.stringify(v));
  return (
    <>
      <ToggleGroup
        value={[code(line.value)]}
        onValueChange={(v) => v[0] !== undefined && line.set(JSON.parse(v[0]))}
        size="sm"
        variant="outline"
        spacing={0}
        className="flex-wrap"
        aria-label={line.label}
      >
        {line.options
          .filter((o) => !Array.isArray(o.value) || o.value.length === 0)
          .filter((o) => o.value !== exactTracks)
          .map((o) => (
            <ToggleGroupItem
              key={code(o.value)}
              value={code(o.value)}
              aria-label={o.value === "ask" ? o.text : undefined}
            >
              {o.value === "ask" ? x.t("choices.askShort") : o.text}
            </ToggleGroupItem>
          ))}
      </ToggleGroup>
      {line.options.some((o) => Array.isArray(o.value) && o.value.length === 0) ? (
        // Off is offered: the subtitles come with something else.
        <p className="text-xs text-muted-foreground">{x.t("choices.subtitlesWhere")}</p>
      ) : null}
      <p className="text-xs font-medium">{x.t("choices.pickLanguages")}</p>
    </>
  );
}
