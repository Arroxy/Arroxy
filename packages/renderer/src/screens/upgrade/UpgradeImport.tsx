// The import's question after old Arroxy, in the side pane beside the
// queue: what the core says would come over, read anew each time the pane
// opens, as one short list with a box to tick on each row.  What a row's
// settings and profiles would become here is behind its arrow, and what
// stays behind whatever is ticked behind one under the list.  Bring over
// sends what is ticked; Start fresh, on its arrow, sends nothing.  Every box
// starts ticked: the user came from old Arroxy and unticks what should stay
// behind.  The core reads old Arroxy's file again when the answer comes and
// writes it once, so the pane only says what it will be.

import {
  ChevronDown,
  Cookie,
  Download,
  FolderOpen,
  Info,
  KeyRound,
  type LucideIcon,
  Network,
  Palette,
  Settings2,
  SlidersHorizontal,
  Wrench,
} from "lucide-react";
import { codeKey, importLeftList } from "@arroxy/client/text";
import { formatBytes } from "@arroxy/client/bytes";
import { type Hotkey, ofHotkey } from "@/commands/keys";
import { CodedText } from "@/components/coded";
import { Pane, SplitButton } from "@/components/pane";
import { keysText } from "@/components/shortcut";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { AskLanguage } from "@/components/ask-language";
import { windowLanguage } from "@/lib/i18n";
import { type ImportRead, useStore } from "@/store";
import type { Key } from "@/view/choices";
import { profileNameOf } from "@/view/profile";
import { valueText } from "@/view/value";
import { cn } from "@/lib/utils";
import { offeredLine } from "./oldData";
import { type Group, type ImportQuestion, SIGN_INS, useImportQuestion } from "./question";
import { Retry } from "./Retry";

type Change = ImportRead["groups"][number]["changes"][number];
type Line = ImportRead["left"][number];

export function UpgradeImport({ onClose }: { onClose: () => void }) {
  const x = useText();
  const s = useStore();
  const q = useImportQuestion(true, onClose);
  const { loaded } = q;
  const second = loaded._tag === "ready" && loaded.record.second === true;
  const leave = x.t(second ? "upgradeImport.leave" : "upgradeImport.fresh");
  const frame = {
    title: x.t("upgradeImport.title"),
    closeLabel: x.t("upgradeImport.close"),
    onClose,
  };
  if (loaded._tag === "loading")
    return (
      <Pane {...frame}>
        <div role="status" className="flex items-center gap-2 p-4 text-sm">
          <Spinner aria-hidden />
          {x.t("upgradeImport.loading")}
        </div>
      </Pane>
    );
  if (loaded._tag !== "ready")
    return (
      <Pane {...frame}>
        <p role="status" className="p-4 text-sm text-muted-foreground">
          {x.t(loaded._tag === "gone" ? "upgradeImport.answered" : "upgradeImport.noCore")}
        </p>
        {loaded._tag === "failed" ? (
          <Retry label={x.t("upgradeImport.retry")} again={q.round > 0} onRetry={q.retry} />
        ) : null}
      </Pane>
    );

  const { record } = loaded;
  const bring = !q.nothing;
  // The core refuses any answer about the sign-ins alone from elsewhere, whose row says why.
  const elsewhere =
    s.shell === undefined &&
    record.profiles.length === 0 &&
    record.groups.length > 0 &&
    record.groups.every((g) => g.group === SIGN_INS);
  return (
    <Pane
      {...frame}
      note={<KeptNotice />}
      actions={
        elsewhere ? undefined : (
          <SplitButton
            label={bring ? x.t("upgradeImport.bring") : leave}
            onClick={bring ? q.answer : q.fresh}
            busy={q.sending}
            moreLabel={x.t("upgradeImport.more")}
            more={bring ? [{ key: "fresh", label: leave, onClick: q.fresh, ends: true }] : []}
          />
        )
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-pretty">
          {x.t(second ? "upgradeImport.secondLead" : "upgradeImport.lead")}
        </p>
        <ImportChoices record={record} q={q} />
      </div>
    </Pane>
  );
}

// Old Arroxy's shortcut is one row, as Settings has one row for it: Off
// where it was off, though its keys come over too, unused until it is
// turned on; else its keys.  The core lists the switch only when it was off.
// The look is one line too: old Arroxy had one for light and dark.
const oneLineEach = (changes: ReadonlyArray<Change>) => {
  const off = changes.some((c) => c.on === "device" && c.key === "hotkeyOn" && c.value === false);
  return changes.filter(
    (c) => c.on !== "device" || (c.key !== "darkTheme" && !(off && c.key === "hotkey")),
  );
};

const toggle = <K extends string>(set: ReadonlySet<K>, key: K, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

const icons: Readonly<Record<string, LucideIcon>> = {
  old_downloads: Download,
  explore_sign_ins: KeyRound,
  downloads: FolderOpen,
  network: Network,
  preferences: Palette,
  sign_in: Cookie,
  tools: Wrench,
};

/** The arrow at a row's end that shows and hides what follows it; `name` says of what. */
function Arrow({ name }: { name: string }) {
  return (
    <CollapsibleTrigger
      render={<Button size="icon-xs" variant="ghost" className="group" aria-label={name} />}
    >
      <ChevronDown className="transition-transform group-data-panel-open:rotate-180" aria-hidden />
    </CollapsibleTrigger>
  );
}

/** One thing that can come over: its box, its name, at most one line, and the rest behind its arrow. */
function Choice({
  icon: Icon,
  title,
  line,
  told = [],
  children,
  ...box
}: {
  icon: LucideIcon;
  title: string;
  line?: string | undefined;
  /** What the core says it costs, shown without the arrow. */
  told?: ImportRead["notices"];
  /** What the arrow shows; no arrow without it. */
  children?: React.ReactNode;
} & Pick<
  React.ComponentProps<typeof Checkbox>,
  "checked" | "indeterminate" | "disabled" | "onCheckedChange"
>) {
  const x = useText();
  return (
    <Collapsible className="px-4 py-3">
      <div className="flex items-center gap-2">
        <Label
          row
          className={cn(
            "flex min-w-0 flex-1 items-center gap-3",
            !box.disabled && "cursor-pointer",
          )}
        >
          <Checkbox {...box} />
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{title}</span>
            {line === undefined ? null : (
              <span className="text-xs wrap-anywhere text-muted-foreground">{line}</span>
            )}
          </span>
        </Label>
        {children ? <Arrow name={x.t("oldData.detailsOf", { what: title })} /> : null}
      </div>
      {told.map((n) => (
        <p key={n.id} className="ms-14 pt-1 text-xs text-pretty">
          <CodedText kind="notice" c={n} />
        </p>
      ))}
      {children ? <CollapsibleContent className="ms-14 pt-2">{children}</CollapsibleContent> : null}
    </Collapsible>
  );
}

// The tool a notice is about.
const toolOf = (n: { readonly params?: unknown }) =>
  String((n.params as { readonly tool?: unknown } | undefined)?.tool);

const lineList = "text-xs wrap-anywhere text-muted-foreground";

/**
 * What can come over, a row each for old downloads, the old sign-ins and
 * each group of settings, and one for the profiles, which are ticked one by
 * one behind its arrow; under the list, what stays behind: the pane's body,
 * and the first-start step's.
 */
export function ImportChoices({
  record,
  q: { groups, profiles, setGroups, setProfiles, sending, retry, round },
}: {
  record: ImportRead;
  q: Pick<
    ImportQuestion,
    "groups" | "profiles" | "setGroups" | "setProfiles" | "sending" | "retry" | "round"
  >;
}) {
  const x = useText();
  const s = useStore();
  // Where a setting lands and what it becomes, in the window's words.
  const changeLabel = (c: Change) =>
    c.on === "device"
      ? x.pref(c.key)
      : c.on === "setting"
        ? x.t(`code.setting.${c.key}`, { defaultValue: c.key })
        : x.t(codeKey("value", `ChoiceKey.${c.key}`), { defaultValue: c.key });
  const changeValue = (c: Change): string => {
    const v = c.value as unknown;
    if (c.on === "defaults" || c.on === "general") return valueText(x, c.key as Key, v);
    if (typeof v === "boolean") return x.t(v ? "upgradeImport.on" : "upgradeImport.off");
    if (c.key === "theme") return x.t(`settings.themes.${String(v)}`, { defaultValue: String(v) });
    if (c.key === "lightTheme" || c.key === "darkTheme")
      return x.t(`settings.theme.${String(v)}`, { defaultValue: String(v) });
    if (c.key === "language" && typeof v === "string")
      return new Intl.DisplayNames([x.lang], { type: "language" }).of(v) ?? v;
    if (c.key === "zoom" && typeof v === "number")
      return x.t("upgradeImport.percent", { value: x.number(v) });
    const keys = v as { readonly key?: unknown; readonly modifiers?: unknown } | null;
    if (c.key === "hotkey" && typeof keys?.key === "string" && Array.isArray(keys.modifiers))
      // Isolated left to right, as the keys read: ⇧ and ⌘ have no direction of
      // their own and would follow a right-to-left line.
      return `\u2066${keysText(ofHotkey(v as Hotkey))}\u2069`;
    if (c.key === "speed_limit" && typeof v === "number")
      return x.t("upgradeImport.perSecond", { size: formatBytes(x.lang, v) });
    if (typeof v === "number") return x.number(v);
    // A path or an address, left to right whatever the line's direction.
    if (typeof v === "string") return `\u2066${v}\u2069`;
    const o = v as { readonly url?: unknown; readonly name?: unknown } | null;
    if (typeof o?.url === "string") return `\u2066${o.url}\u2069`;
    if (typeof o?.name === "string") return x.name.browser(o.name);
    return JSON.stringify(v);
  };
  // Everything that stays behind, in one place.
  const left: ReadonlyArray<Line> = [
    ...record.left,
    ...record.groups.flatMap((g) => g.left),
    ...record.profiles.flatMap((p) => p.left),
  ];
  const all = record.profiles.map((p) => p.id);
  const made = (g: Group) => g === "old_downloads" || g === SIGN_INS;
  // What a person made there comes before how it was set up.
  const rows = [
    ...record.groups.filter((g) => made(g.group)),
    ...record.groups.filter((g) => !made(g.group)),
  ];

  return (
    <div className="flex flex-col gap-3 text-sm">
      {record.failed !== undefined ? (
        <div className="flex flex-col items-start gap-2">
          <p role="status">
            {x.t("upgradeImport.unreadable", {
              reason: x.t(codeKey("value", `ImportFailed.${record.failed}`), {
                defaultValue: record.failed,
              }),
            })}
          </p>
          <Retry
            label={x.t("upgradeImport.retry")}
            again={round > 0}
            onRetry={retry}
            className="m-0"
          />
        </div>
      ) : null}
      {rows.length + all.length > 0 ? (
        <div className="divide-y rounded-xl border bg-card">
          {rows.map((g) => {
            const elsewhere = g.group === SIGN_INS && s.shell === undefined;
            return (
              <Choice
                key={g.group}
                icon={icons[g.group] ?? Settings2}
                title={x.t(codeKey("value", `ImportGroup.${g.group}`), { defaultValue: g.group })}
                line={elsewhere ? x.t("oldData.inTheApp") : offeredLine(x, g)}
                told={record.notices.filter((n) =>
                  g.changes.some((c) => c.on === "setting" && c.key === `tools.${toolOf(n)}`),
                )}
                checked={groups.has(g.group)}
                disabled={sending || elsewhere}
                onCheckedChange={(c) => setGroups(toggle(groups, g.group, c))}
              >
                {g.changes.length === 0 ? null : (
                  <ul className={lineList}>
                    {oneLineEach(g.changes).map((c) => (
                      <li key={`${c.on}:${c.key}`}>
                        {x.t("upgradeImport.becomes", {
                          what: changeLabel(c),
                          value: changeValue(c),
                        })}
                        <LanguageNote value={c.value} lacking={c.lacking} />
                      </li>
                    ))}
                  </ul>
                )}
              </Choice>
            );
          })}
          {all.length === 0 ? null : (
            <Choice
              icon={SlidersHorizontal}
              title={x.t("upgradeImport.profiles", { count: all.length })}
              checked={profiles.size === all.length}
              indeterminate={profiles.size > 0 && profiles.size < all.length}
              disabled={sending}
              onCheckedChange={(c) => setProfiles(new Set(c ? all : []))}
            >
              <div className="flex flex-col gap-3">
                {record.profiles.map((p) => (
                  <div key={p.id} className="flex flex-col gap-1">
                    <Label row className="w-fit cursor-pointer">
                      <Checkbox
                        checked={profiles.has(p.id)}
                        disabled={sending}
                        onCheckedChange={(c) => setProfiles(toggle(profiles, p.id, c))}
                      />
                      <bdi>{p.name}</bdi>
                    </Label>
                    <ul className={cn("ms-6", lineList)}>
                      <li>
                        {p.made
                          ? x.t("upgradeImport.made")
                          : x.t(p.changes ? "upgradeImport.changes" : "upgradeImport.builtIn", {
                              profile: profileNameOf(x.t, s.profiles, p.profile),
                            })}
                      </li>
                      {p.hidden ? <li>{x.t("upgradeImport.hidden")}</li> : null}
                      {p.shown ? <li>{x.t("upgradeImport.shown")}</li> : null}
                      {p.active ? <li>{x.t("upgradeImport.active")}</li> : null}
                      {(p.over ?? []).map((o) => {
                        const c: Change = { on: "general", key: o.key, value: o.value };
                        return (
                          <li key={o.key}>
                            {x.t("upgradeImport.own", {
                              what: changeLabel(c),
                              value: changeValue(c),
                            })}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </Choice>
          )}
        </div>
      ) : null}
      {left.length === 0 ? null : (
        <Collapsible className="px-1 text-xs text-muted-foreground">
          <CollapsibleTrigger className="group flex items-center gap-1 rounded-md outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            {x.t("upgradeImport.behind")}
            <ChevronDown
              className="size-3 shrink-0 transition-transform group-data-panel-open:rotate-180"
              aria-hidden
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-1 wrap-anywhere">
            {x.t("upgradeImport.behindWhat", { what: importLeftList(x.t, x.lang, left, x.name) })}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/**
 * Beside the question's answer: answering leaves old Arroxy's settings as
 * they were, since the core only reads them (ARCHITECTURE.md, Updates, the
 * import from old Arroxy).
 */
export function KeptNotice({ className }: { className?: string }) {
  const x = useText();
  return (
    // A span, as the pane footer's note it sits in is one.
    <span className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)}>
      <Info className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0">{x.t("upgradeImport.kept")}</span>
    </span>
  );
}

/**
 * Under the import's line for a language without words, where the core names
 * it (`lacking`): what this window will show instead once old Arroxy's
 * `value` is its setting, from its own system's languages, and Ask for it.
 */
function LanguageNote({
  value,
  lacking,
}: {
  readonly value: unknown;
  readonly lacking: string | undefined;
}) {
  const x = useText();
  const note = x.languageNote(
    lacking,
    typeof value === "string" ? windowLanguage(value).shown : undefined,
  );
  if (note === undefined || lacking === undefined) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span> {note}</span>
      <AskLanguage language={lacking} />
    </span>
  );
}
