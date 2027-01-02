// Settings' pages about torrents: how all of them run.  What one torrent does
// otherwise is in its details.  Which setting stands where is pages.ts's.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Folder, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { torrentSettings } from "@arroxy/contract/torrents";
import { Schema } from "effect";
import { Group, Row } from "@/components/page";
import { Hinted } from "@/components/hint";
import { SavedInput } from "@/components/saved-input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import {
  type Setting,
  type TorrentCategory,
  useStore,
  useStoreNow,
  useTorrentCategories,
  useTorrentCount,
} from "@/store";
import { useSharingSays, useTorrentSetting } from "@/screens/torrents/FirstVisit";
import { NumberField, useGoals } from "@/screens/torrents/NumberField";
import {
  FolderBox,
  kindOfSharing,
  kindsOfSharing,
  ruleOfKind,
  type SharingKind,
  USUAL,
} from "@/screens/torrents/parts";
import { useEndsAsk } from "@/screens/torrents/ends";
import { type Sorting, useSorting } from "@/screens/torrents/sorting";
import { OpensRows } from "@/screens/torrents/opens";
import { TextAsk } from "@/screens/torrents/TextAsk";
import type { Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { type Connection, isVpn, noWayOf, type ProxyRule, type Route } from "@/view/torrentWay";
import { type TorrentPage, torrentPages } from "@/view/torrentPages";
import { inOrder } from "@/view/torrentFilters";
import { folderName } from "@/view/value";
import { keepTorrentLook, readTorrentLook, type TorrentLook } from "@/view/torrentTable";
import { SHARE_BACK, type Sharing } from "@/view/torrents";
import { SettingRow, settingValue } from "./SettingsScreen";

export function TorrentSettings({ page }: { page: TorrentPage }) {
  const x = useText();
  const groups = torrentPages[page].map((g) =>
    g.id === "adding" ? (
      <Adding key={g.id} keys={g.keys} />
    ) : (
      <Group
        key={g.id}
        title={
          g.id === "only" ? x.t(`settings.section.${page}`) : x.t(`settings.torrent.group.${g.id}`)
        }
        hint={g.id === "only" || g.id === "way" ? x.t(`settings.torrent.about.${page}`) : undefined}
      >
        {g.keys.map((k) => (
          <TorrentRow key={k} k={k} />
        ))}
      </Group>
    ),
  );
  if (page === "torrentsGeneral")
    return (
      <>
        <ThePage />
        <OpensRows />
      </>
    );
  if (page === "torrentsCategories") return <Categories />;
  return groups;
}

/** One of the core's settings, with its own control where a plain one doesn't do. */
function TorrentRow({ k }: { k: string }) {
  switch (k) {
    case "torrents.folder":
      return <FolderRow />;
    case "torrents.sharing":
      return <SharingRows />;
    case "torrents.spare":
      return <SpareRow />;
    case "torrents.connection":
      return <ConnectionRow />;
    case "torrents.proxy":
      return <ProxyRow />;
    case "torrents.blocked":
      return <BlockedRow />;
    case "torrents.told_address":
      return <ToldRow />;
    default:
      return <SettingRow k={k} />;
  }
}

/** How the page looks on this device, which its own buttons change too. */
const useLook = () => {
  const [look, setLook] = useState(readTorrentLook);
  return [
    look,
    (to: Partial<TorrentLook>) => {
      // Read anew: the page may have kept something since.
      const next = { ...readTorrentLook(), ...to };
      keepTorrentLook(next);
      setLook(next);
    },
  ] as const;
};

function ThePage() {
  const x = useText();
  const [look, change] = useLook();
  const two = (
    key: "table" | "under",
    words: { readonly yes: string; readonly no: string },
    hint?: string,
  ) => {
    const name = x.t(`settings.torrent.${key}`);
    return (
      <Row label={name} hint={hint} values={[words.yes, words.no]}>
        <ToggleGroup
          value={[look[key] ? "yes" : "no"]}
          onValueChange={(v) => v[0] && change({ [key]: v[0] === "yes" })}
          size="sm"
          variant="outline"
          aria-label={name}
        >
          <ToggleGroupItem value="yes">{words.yes}</ToggleGroupItem>
          <ToggleGroupItem value="no">{words.no}</ToggleGroupItem>
        </ToggleGroup>
      </Row>
    );
  };
  const line = x.t("settings.torrent.line");
  return (
    <Group title={x.t("settings.torrent.group.page")}>
      {two(
        "table",
        { yes: x.t("settings.torrent.asTable"), no: x.t("settings.torrent.asCards") },
        x.t("settings.torrent.tableHint"),
      )}
      {two("under", {
        yes: x.t("settings.torrent.underList"),
        no: x.t("settings.torrent.besideList"),
      })}
      <Row label={line} hint={x.t("settings.torrent.lineHint")}>
        <Switch
          checked={look.line}
          onCheckedChange={(to) => change({ line: to })}
          aria-label={line}
        />
      </Row>
    </Group>
  );
}

function Adding({ keys }: { keys: ReadonlyArray<string> }) {
  const x = useText();
  const [look, change] = useLook();
  const name = x.t("settings.torrent.asks");
  return (
    <Group title={x.t("settings.torrent.group.adding")}>
      <Row label={name} hint={x.t("settings.torrent.asksHint")}>
        <Switch
          checked={look.asks}
          onCheckedChange={(asks) => change({ asks })}
          aria-label={name}
        />
      </Row>
      {keys.map((k) => (
        <TorrentRow key={k} k={k} />
      ))}
    </Group>
  );
}

function FolderRow() {
  const x = useText();
  const { save } = useTorrentSetting<string>("folder");
  const [why, setWhy] = useState<Unsaved>();
  return (
    <SettingRow
      k="torrents.folder"
      control={(_set, value, disabled) => (
        <span className="flex w-96 max-w-full flex-col gap-1">
          <FolderBox
            folder={typeof value === "string" ? value : USUAL}
            title={x.t("torrents.ask.pick")}
            disabled={disabled}
            save={save}
            onRefused={setWhy}
          />
          {why ? <UnsavedLine why={why} id="torrents.folder-refused" /> : null}
        </span>
      )}
    />
  );
}

function SharingRows() {
  const x = useText();
  const says = useSharingSays();
  const { value: rule = SHARE_BACK, fixed, save } = useTorrentSetting<Sharing>("sharing");
  // The person's own numbers stay where they look at the others and come back.
  const [kept, setKept] = useState(rule._tag === "share_back" ? rule : SHARE_BACK);
  const [why, setWhy] = useState<Unsaved>();
  const back = rule._tag === "share_back" ? rule : undefined;
  useEffect(() => void (back && setKept(back)), [back]);
  const ends = useEndsAsk();
  // Where the person took a number back, its field shows the one that holds again.
  const [backs, setBacks] = useState(0);
  const inTurn = (value: unknown, write: () => Promise<Unsaved | undefined>) =>
    ends.inTurn(
      [{ ref: { _tag: "setting", key: "torrents.sharing" }, patch: { value: value ?? null } }],
      write,
    );
  const goal = useGoals(back, async (to) => {
    const no = await inTurn(to, () => save(to));
    if (no === false) {
      setBacks((n) => n + 1);
      return false;
    }
    setKept(to);
    setWhy(no);
    return true;
  });
  const none = x.t("torrents.limits.none");
  const name = x.t("code.setting.torrents.sharing");
  return (
    <>
      {ends.dialog}
      <SettingRow
        k="torrents.sharing"
        hint={says(rule)}
        via={async (value, write) => (await inTurn(value, write)) || undefined}
        control={(set, _value, disabled) => (
          <ToggleGroup
            value={[kindOfSharing(rule)]}
            onValueChange={(v) => {
              // Over a number that leaving its field for this press has just saved.
              if (v[0]) void set(ruleOfKind(v[0] as SharingKind, kept), { latest: true });
            }}
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={name}
            // In a card too narrow for its three, their words wrap.
            className="max-w-full items-stretch *:h-auto *:min-h-7 *:min-w-0 *:shrink *:whitespace-normal"
          >
            {kindsOfSharing.map((k) => (
              <ToggleGroupItem key={k} value={k}>
                {x.t(`torrents.ask.${k}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      />
      {back
        ? (["ratio", "hours"] as const).map((key) => (
            <Row
              key={key}
              label={x.t(`torrents.limits.${key}`)}
              hint={key === "ratio" ? x.t("settings.torrent.ratioHint") : undefined}
            >
              <NumberField
                again={backs}
                label={x.t(`torrents.limits.${key}`)}
                value={back[key]}
                placeholder={none}
                disabled={fixed}
                set={(n) => goal({ [key]: n })}
              />
              {key === "hours" && why ? (
                <UnsavedLine why={why} id="torrents.sharing-refused" />
              ) : null}
            </Row>
          ))
        : null}
    </>
  );
}

function Categories() {
  const x = useText();
  const { acts, dialog } = useSorting();
  const categories = inOrder(useTorrentCategories() ?? [], x.lang);
  return (
    <Group
      title={x.t("settings.section.torrentsCategories")}
      hint={x.t("settings.torrent.about.torrentsCategories")}
    >
      {categories.map((c) => (
        <CategoryRow key={c.ref.id} c={c} acts={acts} />
      ))}
      <div className="px-4 py-3">
        <Button size="sm" variant="outline" onClick={() => acts.newCategory([])}>
          <Plus aria-hidden />
          {x.t("torrents.sort.newCategoryAsk")}
        </Button>
        {dialog}
      </div>
      <TorrentRow k="torrents.category_moves" />
    </Group>
  );
}
function CategoryRow({ c, acts }: { c: TorrentCategory; acts: Sorting }) {
  const x = useText();
  const count = useTorrentCount((t) => t.category?.id === c.ref.id);
  const { folder, sharing } = c.spec as { readonly folder?: string; readonly sharing?: Sharing };
  const button = (words: string, icon: ReactNode, press: () => void) => (
    <Hinted
      hint={words}
      render={<Button size="icon-sm" variant="ghost" aria-label={words} onClick={press} />}
    >
      {icon}
    </Hinted>
  );
  return (
    <Row
      label={c.message}
      icon={<Folder aria-hidden className="size-4 text-muted-foreground" />}
      hint={x.joined([
        folder === undefined ? x.t("settings.torrent.usualFolder") : folderName(x, folder),
        sharing === undefined
          ? x.t("settings.torrent.usualSharing")
          : x.t(`torrents.ask.${kindOfSharing(sharing)}`),
        x.t("settings.torrent.inCategory", { count }),
      ])}
    >
      {button(x.t("torrents.sort.editOne", { name: c.message }), <Pencil aria-hidden />, () =>
        acts.editCategory(c),
      )}
      {button(
        x.t("torrents.sort.removeOne", { name: c.message }),
        <Trash2 aria-hidden />,
        () => void acts.removeCategory(c),
      )}
    </Row>
  );
}

const GB = 1_000_000_000;
function SpareRow() {
  const x = useText();
  const r = useStore().settings.find((q) => q.ref.key === "torrents.spare");
  const own = (r?.spec as { readonly value?: number } | undefined)?.value;
  return (
    <SettingRow
      k="torrents.spare"
      control={(set, _value, disabled) => (
        <NumberField
          label={x.t("code.setting.torrents.spare")}
          value={own === undefined ? undefined : own / GB}
          placeholder={typeof r?.shipped === "number" ? x.number(r.shipped / GB) : ""}
          unit={x.t("settings.torrent.gb")}
          orZero
          disabled={disabled}
          set={(n) => void set(n === undefined ? undefined : Math.round(n * GB))}
        />
      )}
    />
  );
}

// How often they are read while the row shows, in ms: nobody tells of one that goes.
const CONNECTIONS_EVERY = 5000;
/** The computer's connections as they are now, none until they are read. */
function useConnections() {
  const now = useStoreNow();
  const [names, setNames] = useState<ReadonlyArray<string>>();
  const here = useRef(true);
  const read = () =>
    void now()
      .getSetting("torrents.connection")
      .then(
        (r) =>
          here.current &&
          setNames(
            ((r?.values ?? []) as ReadonlyArray<Connection>).flatMap((c) =>
              c._tag === "one_connection" ? [c.name] : [],
            ),
          ),
        // The list stays as it was read last.
        () => {},
      );
  useEffect(() => {
    here.current = true;
    read();
    const t = setInterval(read, CONNECTIONS_EVERY);
    return () => {
      here.current = false;
      clearInterval(t);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the row comes
  }, []);
  return { names, read };
}

const ANY = "any";
function ConnectionRow() {
  const x = useText();
  const { names, read } = useConnections();
  const name = x.t("code.setting.torrents.connection");
  return (
    <SettingRow
      k="torrents.connection"
      control={(set, value, disabled) => {
        const held = value as Connection;
        const only = held._tag === "one_connection" ? held.name : undefined;
        const word = (n: string) =>
          names === undefined || names.includes(n)
            ? x.t(isVpn(n) ? "settings.torrent.onlyVpn" : "settings.torrent.onlyOne", { name: n })
            : x.t("settings.torrent.onlyGone", { name: n });
        return (
          <Select
            // A connection may have any name.
            value={only === undefined ? ANY : `=${only}`}
            onValueChange={(v) =>
              v !== null &&
              void set(
                v === ANY
                  ? { _tag: "any_connection" }
                  : { _tag: "one_connection", name: v.slice(1) },
              )
            }
            onOpenChange={(open) => open && read()}
            disabled={disabled}
          >
            <SelectTrigger size="sm" aria-label={name} className="max-w-full min-w-44">
              <SelectValue>
                {only === undefined ? x.t("settings.torrent.anyConnection") : word(only)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value={ANY}>{x.t("settings.torrent.anyConnection")}</SelectItem>
              {[...new Set([...(only === undefined ? [] : [only]), ...(names ?? [])])].map((n) => (
                <SelectItem key={n} value={`=${n}`}>
                  {word(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }}
    />
  );
}

/** The proxy, and why torrents have no way out as the three settings of it are. */
function ProxyRow() {
  const x = useText();
  const s = useStore();
  const of = (key: string): Setting | undefined => s.settings.find((r) => r.ref.key === key);
  const value = (key: string) => {
    const r = of(key);
    return r === undefined ? undefined : settingValue(r);
  };
  const no = noWayOf(
    value("torrents.connection") as Connection | undefined,
    value("torrents.proxy") as ProxyRule | undefined,
    value("route") as Route | undefined,
    of("route")?.computer as Route | undefined,
  );
  return (
    <>
      <SettingRow k="torrents.proxy" />
      {no === undefined ? null : <Warning>{x.t(`settings.torrent.noWay.${no}`)}</Warning>}
    </>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 px-4 py-3 text-sm text-warning">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

const isBlock = Schema.is(torrentSettings["torrents.blocked"].strict);
function BlockedRow() {
  const x = useText();
  const { value: blocked = [], save } = useTorrentSetting<ReadonlyArray<string>>("blocked");
  const [open, setOpen] = useState(false);
  const from = useRef<HTMLButtonElement>(null);
  const name = x.t("code.setting.torrents.blocked");
  return (
    <SettingRow
      k="torrents.blocked"
      control={(_set, _value, disabled) => (
        <>
          <span className="text-sm text-muted-foreground tabular-nums">
            {x.t("settings.torrent.blocked", { count: blocked.length })}
          </span>
          <Button
            ref={from}
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={x.t("settings.torrent.blockedEdit", { name })}
            onClick={() => setOpen(true)}
          >
            {x.t("settings.torrent.edit")}
          </Button>
          {open ? (
            <TextAsk
              title={name}
              about={x.t("settings.torrent.blockedHow")}
              shown={blocked.join("\n")}
              example={"203.0.113.20\n203.0.113.0/24\n203.0.113.1-203.0.113.9"}
              go={x.t("torrents.trackers.save")}
              empty
              from={from}
              takes={(line) => isBlock([line])}
              save={(text) =>
                save([
                  ...new Set(
                    text
                      .split("\n")
                      .map((l) => l.trim())
                      .filter((l) => l !== ""),
                  ),
                ])
              }
              onClose={() => setOpen(false)}
            />
          ) : null}
        </>
      )}
    />
  );
}

function ToldRow() {
  const x = useText();
  const r = useStore().settings.find((q) => q.ref.key === "torrents.told_address");
  const own = (r?.spec as { readonly value?: string } | undefined)?.value;
  return (
    <SettingRow
      k="torrents.told_address"
      control={(set, _value, disabled) => (
        <SavedInput
          className="h-8 w-56"
          dir="ltr"
          disabled={disabled}
          aria-label={x.t("code.setting.torrents.told_address")}
          shown={own ?? ""}
          placeholder={x.t("code.value.UnsetMeaning.automatic")}
          save={(typed) => void set(typed.trim() === "" ? undefined : typed.trim())}
        />
      )}
    />
  );
}
