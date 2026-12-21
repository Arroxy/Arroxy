// The import's question after old Arroxy, in the side pane beside the
// queue: what the core says old Arroxy's settings and profiles would become
// here, read anew each time the pane opens, each group and each profile with
// a box to tick, what stays behind whatever is ticked, and beside the answer
// that old Arroxy's settings stay as they were.  Bring over sends
// what is ticked; Start fresh, on its arrow, sends nothing.  Every box
// starts ticked: the user came from old Arroxy and unticks what should stay
// behind.  The core reads old Arroxy's file again when the answer comes and
// writes it once, so the pane only says what it will be.

import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { codeKey, importLeftList } from "@arroxy/client/text";
import { formatBytes } from "@arroxy/client/bytes";
import { type Hotkey, ofHotkey } from "@/commands/keys";
import { Pane, SplitButton } from "@/components/pane";
import { keysText } from "@/components/shortcut";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Retry } from "./Retry";

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly record: ImportRead };
type Change = ImportRead["groups"][number]["changes"][number];
type Line = ImportRead["left"][number];
export type Group = ImportRead["groups"][number]["group"];

export function UpgradeImport({ onClose }: { onClose: () => void }) {
  const x = useText();
  const s = useStore();
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [groups, setGroups] = useState<ReadonlySet<Group>>(new Set());
  const [profiles, setProfiles] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [round, setRound] = useState(0);

  // Read anew each time the pane opens and on Try again, so what it shows is
  // the file now.
  useEffect(() => {
    let live = true;
    s.importQuestion().then(
      (record) => {
        if (!live) return;
        if (record === undefined) return setLoaded({ _tag: "gone" });
        setLoaded({ _tag: "ready", record });
        setGroups(new Set(record.groups.map((g) => g.group)));
        setProfiles(new Set(record.profiles.map((p) => p.id)));
      },
      () => live && setLoaded({ _tag: "failed" }),
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds, so with `s`
    // here the boxes were ticked again on each change, whatever was unticked.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the question is read on opening and on Try again
  }, [round]);

  const answer = (ticked: { groups: ReadonlyArray<Group>; profiles: ReadonlyArray<string> }) => {
    setSending(true);
    // The groups the core listed, a newer core's own among them, which it takes back.
    const patch = ticked as { groups: ReadonlyArray<never>; profiles: ReadonlyArray<string> };
    s.edit([{ ref: { _tag: "import" }, patch }]).then(
      (r) => {
        const result = r.results[0];
        if (result?.outcome === "changed") return onClose();
        setSending(false);
        const skip = result?.skipped[0];
        s.toast(
          skip === undefined
            ? { key: "upgradeImport.notAnswered" }
            : { key: "upgradeImport.notAnsweredWhy", values: { why: x.code("skip", skip) } },
        );
      },
      () => {
        setSending(false);
        s.toast({ key: "upgradeImport.notAnswered" });
      },
    );
  };
  const fresh = () => answer({ groups: [], profiles: [] });

  const frame = {
    title: x.t("upgradeImport.title"),
    context: x.t("upgradeImport.context"),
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
          <Retry
            label={x.t("upgradeImport.retry")}
            again={round > 0}
            onRetry={() => {
              setLoaded({ _tag: "loading" });
              setRound((n) => n + 1);
            }}
          />
        ) : null}
      </Pane>
    );

  const { record } = loaded;
  const nothing = groups.size === 0 && profiles.size === 0;
  return (
    <Pane
      {...frame}
      note={<KeptNotice />}
      actions={
        record.failed === undefined ? (
          <SplitButton
            label={x.t(nothing ? "upgradeImport.fresh" : "upgradeImport.bring")}
            onClick={() =>
              nothing ? fresh() : answer({ groups: [...groups], profiles: [...profiles] })
            }
            busy={sending}
            moreLabel={x.t("upgradeImport.more")}
            more={
              nothing
                ? []
                : [{ key: "fresh", label: x.t("upgradeImport.fresh"), onClick: fresh, ends: true }]
            }
          />
        ) : (
          <SplitButton
            label={x.t("upgradeImport.fresh")}
            onClick={fresh}
            busy={sending}
            moreLabel={x.t("upgradeImport.more")}
            more={[]}
          />
        )
      }
    >
      <ImportChoices
        record={record}
        groups={groups}
        profiles={profiles}
        setGroups={setGroups}
        setProfiles={setProfiles}
        sending={sending}
        className="p-4"
      />
    </Pane>
  );
}

// Old Arroxy's shortcut is one row, as Settings has one row for it: Off
// where it was off, though its keys come over too, unused until it is
// turned on; else its keys.  The core lists the switch only when it was off.
const oneShortcut = (changes: ReadonlyArray<Change>) =>
  changes.some((c) => c.on === "device" && c.key === "hotkeyOn" && c.value === false)
    ? changes.filter((c) => !(c.on === "device" && c.key === "hotkey"))
    : changes;

const toggle = <K extends string>(set: ReadonlySet<K>, key: K, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

/**
 * What the core says old Arroxy's settings and profiles would become, each
 * group and each profile with its box and what stays behind: the pane's
 * body, and the first-start step's.
 */
export function ImportChoices({
  record,
  groups,
  profiles,
  setGroups,
  setProfiles,
  sending,
  className,
  cards,
}: {
  record: ImportRead;
  groups: ReadonlySet<Group>;
  profiles: ReadonlySet<string>;
  setGroups: (g: ReadonlySet<Group>) => void;
  setProfiles: (p: ReadonlySet<string>) => void;
  sending: boolean;
  className?: string;
  /** Settings and Profiles each in a card under a label, and what stays behind as one line under them, as first start shows it. */
  cards?: boolean;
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
    if (c.key === "language" && typeof v === "string")
      return new Intl.DisplayNames([x.lang], { type: "language" }).of(v) ?? v;
    if (c.key === "zoom" && typeof v === "number")
      return x.t("upgradeImport.percent", { value: x.number(v) });
    if (c.key === "gentle")
      return x.t(`code.choice.gentle.${String(v)}`, { defaultValue: String(v) });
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
  const left = (lines: ReadonlyArray<Line>) =>
    lines.length === 0 ? null : (
      <p className="text-xs text-muted-foreground">
        {x.t("upgradeImport.staysBehind", {
          what: importLeftList(x.t, x.lang, lines),
        })}
      </p>
    );

  return (
    <div className={cn("flex flex-col gap-5 text-sm", className)}>
      {record.failed !== undefined ? (
        <p role="status">
          {x.t("upgradeImport.unreadable", {
            reason: x.t(codeKey("value", `ImportFailed.${record.failed}`), {
              defaultValue: record.failed,
            }),
          })}
        </p>
      ) : null}
      {record.groups.length > 0 ? (
        <section
          className={cn("flex flex-col", cards ? "gap-2" : "gap-3")}
          aria-labelledby="import-settings"
        >
          <h3
            id="import-settings"
            className={cards ? "px-1 text-xs font-medium text-muted-foreground" : "font-medium"}
          >
            {x.t("upgradeImport.settings")}
          </h3>
          <div className={cards ? "divide-y rounded-xl border bg-card" : "contents"}>
            {record.groups.map((g) => (
              <div key={g.group} className={cn("flex flex-col gap-1", cards && "px-4 py-3")}>
                <Label row className="w-fit cursor-pointer">
                  <Checkbox
                    checked={groups.has(g.group)}
                    disabled={sending}
                    onCheckedChange={(c) => setGroups(toggle(groups, g.group, c))}
                  />
                  {x.t(codeKey("value", `ImportGroup.${g.group}`), { defaultValue: g.group })}
                </Label>
                <ul className="ms-6 text-xs text-muted-foreground">
                  {oneShortcut(g.changes).map((c) => (
                    <li key={`${c.on}:${c.key}`}>
                      {x.t("upgradeImport.becomes", {
                        what: changeLabel(c),
                        value: changeValue(c),
                      })}
                      <LanguageNote value={c.value} lacking={c.lacking} />
                    </li>
                  ))}
                </ul>
                <div className="ms-6">{left(g.left)}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {record.profiles.length > 0 ? (
        <section
          className={cn("flex flex-col", cards ? "gap-2" : "gap-3")}
          aria-labelledby="import-profiles"
        >
          <h3
            id="import-profiles"
            className={cards ? "px-1 text-xs font-medium text-muted-foreground" : "font-medium"}
          >
            {x.t("upgradeImport.profiles")}
          </h3>
          <div className={cards ? "divide-y rounded-xl border bg-card" : "contents"}>
            {record.profiles.map((p) => (
              <div key={p.id} className={cn("flex flex-col gap-1", cards && "px-4 py-3")}>
                <Label row className="w-fit cursor-pointer">
                  <Checkbox
                    checked={profiles.has(p.id)}
                    disabled={sending}
                    onCheckedChange={(c) => setProfiles(toggle(profiles, p.id, c))}
                  />
                  <bdi>{p.name}</bdi>
                </Label>
                <ul className="ms-6 text-xs text-muted-foreground">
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
                        {x.t("upgradeImport.own", { what: changeLabel(c), value: changeValue(c) })}
                      </li>
                    );
                  })}
                </ul>
                <div className="ms-6">{left(p.left)}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {record.left.length > 0 && cards ? (
        <p className="px-1 text-xs text-muted-foreground">
          {x.t("firstStart.staysBehind", {
            what: importLeftList(x.t, x.lang, record.left),
          })}
        </p>
      ) : record.left.length > 0 ? (
        <section className="flex flex-col gap-1" aria-labelledby="import-left">
          <h3 id="import-left" className="font-medium">
            {x.t("upgradeImport.always")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {importLeftList(x.t, x.lang, record.left)}
          </p>
        </section>
      ) : null}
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
