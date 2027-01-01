// Settings' models that run on this computer: the one that writes down speech
// and the one that translates, each with the languages it has here, to get
// another ahead of need, or remove one.  Languages of one file are one chip,
// since they come and go together.
import { AudioLines, Languages, type LucideIcon, Plus, Search, Speech, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { TelegramMark } from "@/components/brand-icons";
import { DownloadProgress } from "@/components/download-progress";
import { Group } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere } from "@/screens/coming/ComingHere";
import { type TextModel, useOff, useStore, useTextModels } from "@/store";
import { unsaved, type Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { byName, sharing, type ModelLanguage, type Shared } from "./languages";
import { useModelWhy } from "./why";

const icons = { speech: AudioLines, translation: Languages } as const;
/** What a model does, by a word this window has; a newer core may serve another. */
const known = (does: TextModel["does"]): does is keyof typeof icons => Object.hasOwn(icons, does);

// A tab's sign beside its name, or over it where a phone has no room for three.
const tab =
  "gap-1.5 px-4 py-2.5 text-sm font-medium max-[30rem]:flex-col max-[30rem]:gap-0.5 max-[30rem]:px-1 max-[30rem]:text-center max-[30rem]:text-xs max-[30rem]:whitespace-normal";

export function Models() {
  const x = useText();
  const models = (useTextModels() ?? []).flatMap((m) =>
    known(m.does) ? [{ m, does: m.does }] : [],
  );
  if (models.length === 0) return null;
  return (
    <Group title={x.t("settings.models.title")} hint={x.t("settings.models.hint")}>
      <Tabs defaultValue={models[0]!.m.ref.id} className="gap-0">
        <div className="flex divide-x border-b">
          <TabsList
            variant="line"
            className="h-auto! flex-2 gap-0 divide-x rounded-none p-0"
            aria-label={x.t("settings.models.title")}
          >
            {models.map(({ m, does }) => {
              const Icon = icons[does];
              return (
                <TabsTrigger
                  key={m.ref.id}
                  value={m.ref.id}
                  className={cn(
                    "h-auto justify-start rounded-none after:bottom-0! data-active:after:bg-primary",
                    tab,
                  )}
                >
                  <Icon aria-hidden />
                  {x.t(`settings.models.${does}`)}
                </TabsTrigger>
              );
            })}
          </TabsList>
          <ComingHere id="listen" inside className="min-w-0 flex-1">
            <span className={cn("flex flex-1 items-center", tab)}>
              <Speech aria-hidden className="size-4 shrink-0" />
              {x.t("settings.models.voices")}
            </span>
          </ComingHere>
        </div>
        {models.map(({ m, does }) => (
          <TabsContent key={m.ref.id} value={m.ref.id}>
            <ModelCard m={m} icon={icons[does]} />
          </TabsContent>
        ))}
      </Tabs>
    </Group>
  );
}

function ModelCard({ m, icon: Icon }: { m: TextModel; icon: LucideIcon }) {
  const x = useText();
  const s = useStore();
  const [problem, setProblem] = useState<Unsaved>();
  const off = useOff();
  const names = (of: Shared) => x.lists().format(of.languages.map(x.name.language));
  const write = (patch: object) => {
    setProblem(undefined);
    void unsaved(s.edit([{ ref: m.ref, patch } as never])).then(setProblem);
  };
  const why = useModelWhy();
  const shared = sharing(m.languages);
  const having = shared.filter((g) => g.state === "here");
  const getting = shared.filter((g) => g.state === "getting");
  const good = m.languages.filter((l) => l.mark === "good").length;
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 shrink-0 text-muted-foreground [&>*]:size-5">
        {m.by === "Telegram" ? <TelegramMark /> : <Icon aria-hidden />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
            {m.message}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {m.size > 0 ? x.bytes(m.size) : x.t("settings.models.notHere")}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {x.t("settings.models.about", { by: m.by })}{" "}
            {x.t("settings.models.knows", { good, weak: m.languages.length - good })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {having.map((g) => (
            <Chip
              key={g.key}
              remove={x.t("settings.models.remove", { languages: names(g) })}
              // A fetch going on may need what it would take.
              disabled={m.progress !== undefined}
              onRemove={() => write({ remove: { language: g.languages[0] } })}
            >
              {names(g)}
            </Chip>
          ))}
          <AddLanguage m={m} get={(language) => write({ get: { language } })} />
        </div>
        {m.progress === undefined ? null : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="min-w-0 flex-1" role="status">
              {getting.length === 0
                ? // A pair's other way, or what tells the language spoken.
                  x.t("settings.models.gettingMore")
                : x.t("settings.models.getting", {
                    languages: x
                      .lists()
                      .format(getting.flatMap((g) => g.languages.map(x.name.language))),
                  })}
              <DownloadProgress progress={m.progress} label={m.message} />
            </div>
            <Button size="xs" variant="outline" onClick={() => write({ stop: {} })}>
              {x.t("settings.models.stop")}
            </Button>
          </div>
        )}
        {shared.map((g) => {
          if (g.state !== "failed" || g.failure === undefined) return null;
          return (
            <p key={g.key} role="alert" className="flex flex-wrap items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 text-destructive">
                {x.t("settings.models.failed", { languages: names(g) })} {why(g.failure)}
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => write({ get: { language: g.languages[0] } })}
              >
                {x.t("settings.models.again")}
              </Button>
            </p>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground empty:hidden">
          {having.length === 0 ? null : <p>{x.t("settings.models.rest")}</p>}
          {m.size > 0 && m.progress === undefined ? (
            <Button size="xs" variant="ghost" onClick={() => write({ remove: {} })}>
              {x.t("settings.models.removeAll")}
            </Button>
          ) : null}
        </div>
        {m.does === "translation" && off?.has("ai_sources") === false ? (
          <p className="text-xs text-muted-foreground">{x.t("settings.models.ownAi")}</p>
        ) : null}
        {problem ? <UnsavedLine why={problem} /> : null}
        {m.does === "speech" ? (
          <ComingHere id="speechModels" inside className="flex">
            <span className="flex flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
              <Search aria-hidden className="size-4 shrink-0" />
              {x.t("settings.models.bigger")}
            </span>
          </ComingHere>
        ) : null}
      </div>
    </div>
  );
}

function Chip({
  children,
  remove,
  disabled,
  onRemove,
}: {
  children: ReactNode;
  remove: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <span className="flex max-w-full items-center gap-1 rounded-full border bg-background py-0.5 ps-2.5 pe-1 text-xs">
      <span className="min-w-0">{children}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        className="size-5 shrink-0 rounded-full text-muted-foreground"
        aria-label={remove}
        title={remove}
        disabled={disabled}
        onClick={onRemove}
      >
        <X aria-hidden className="size-3" />
      </Button>
    </span>
  );
}

/** The languages the model knows, to find by name, each with what getting it takes. */
function AddLanguage({ m, get }: { m: TextModel; get: (language: string) => void }) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const found = byName(m.languages, x.name.language, x.lang, query);
  const weak = ({ wrong }: ModelLanguage) =>
    wrong === undefined
      ? x.t("settings.models.lessExact")
      : x.t("settings.models.wrong", { wrong: x.number(wrong) });
  return (
    <Popover
      open={open}
      onOpenChange={(on) => {
        setOpen(on);
        setQuery("");
      }}
    >
      <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
        <Plus aria-hidden />
        {x.t("settings.models.add")}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 gap-1 p-1">
        <Input
          type="search"
          className="h-8 text-sm"
          aria-label={x.t("choices.languages.search")}
          placeholder={x.t("choices.languages.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {found.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {x.t("settings.models.unknown", { model: m.message })}
          </p>
        ) : (
          <ul className="max-h-64 overflow-y-auto">
            {found.map(({ l, name }) => (
              <li key={l.language}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={l.state === "here" || l.state === "getting"}
                  className="h-auto w-full justify-between gap-3 py-1.5 text-start font-normal"
                  onClick={() => {
                    get(l.language);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0">
                    {name}
                    {l.mark === "good" ? null : (
                      <span className="block text-xs whitespace-normal text-muted-foreground">
                        {weak(l)}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {l.state === "here"
                      ? x.t("settings.models.here")
                      : l.state === "getting"
                        ? x.t("settings.models.gettingOne")
                        : x.bytes(l.size)}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
