// What a site's next download must pass, side by side: its door, which only
// the site opens, and the numbers Arroxy keeps to there, each with how full it
// is.  The one that holds the next download is marked.  In the queue by site
// and in a download's In line tab.
import {
  DoorClosed,
  DoorOpen,
  Gauge,
  LogIn,
  type LucideIcon,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  SquareStack,
  Timer,
} from "lucide-react";
import { asksMoreOf } from "@arroxy/contract/values";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { Countdown } from "@/components/countdown";
import { Button } from "@/components/ui/button";
import { useWords } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTaskNow } from "@/store";
import { useAct } from "@/view/action";
import { useEdit } from "@/view/edit";
import { useGo } from "@/view/nav";
import {
  accountDoors,
  type Count,
  type Door,
  doorOf,
  type DoorTone,
  doorTone,
  type Gate,
} from "@/view/queueSites";

export const doorIcon: Readonly<Record<Door["is"], LucideIcon>> = {
  open: DoorOpen,
  closed: DoorClosed,
  trying: LogIn,
};
export const doorText: Readonly<Record<DoorTone, string>> = {
  calm: "text-muted-foreground",
  moves: "text-primary",
  look: "text-warning",
  refused: "text-destructive",
};
// Amber and red never tint a ground: the edge and the words carry them.
const doorEdge: Readonly<Record<DoorTone, string>> = {
  calm: "",
  moves: "border-primary bg-primary/10",
  look: "border-warning",
  refused: "border-destructive",
};

/** The door's state in a few words: why, where it is closed. */
export const useDoorSays = () => {
  const { t } = useWords();
  return (d: Door): string =>
    d.is === "open"
      ? t("queue.line.door.open")
      : d.is === "trying"
        ? t("queue.line.door.trying")
        : d.why === "slow_down" ||
            d.why === "blocked" ||
            d.why === "bot_check" ||
            d.why === "unclear"
          ? t(`queue.line.door.${d.why}`)
          : t("queue.line.door.closed");
};

export const limitNames = ["atOnce", "pause", "hour"] as const;
export type Which = (typeof limitNames)[number];
export const limitIcon: Readonly<Record<Which, LucideIcon>> = {
  atOnce: SquareStack,
  pause: Timer,
  hour: Gauge,
};
// What − and + go through; the pause in milliseconds, and 0 an hour for no limit, the most there is.
const ladders: Readonly<Record<Which, ReadonlyArray<number>>> = {
  atOnce: [1, 2, 3, 4, 5, 6, 8],
  pause: [0, 1, 2, 3, 6, 10, 15, 20, 30, 60, 120, 300].map((s) => s * 1000),
  hour: [10, 20, 30, 50, 100, 200, 300, 500, 1000, 0],
};
const rank = (which: Which, n: number) => (which === "hour" && n === 0 ? Infinity : n);
const stepped = (which: Which, n: number, by: 1 | -1): number | undefined =>
  by === 1
    ? ladders[which].find((v) => rank(which, v) > rank(which, n))
    : ladders[which].findLast((v) => rank(which, v) < rank(which, n));
/** A number's − and +; one with nowhere to go is off. */
export function Stepper({
  what,
  less,
  more,
}: {
  what: string;
  less: (() => void) | undefined;
  more: (() => void) | undefined;
}) {
  const { t } = useWords();
  return (
    <span className="flex shrink-0 gap-0.5">
      {(
        [
          [Minus, less, "queue.line.limits.less"],
          [Plus, more, "queue.line.limits.more"],
        ] as const
      ).map(([Icon, press, says]) => (
        <Button
          key={says}
          size="icon"
          variant="ghost"
          className="size-7 pointer-coarse:size-11"
          aria-label={t(says, { what })}
          disabled={press === undefined}
          onClick={press}
        >
          <Icon className="size-3.5" aria-hidden />
        </Button>
      ))}
    </span>
  );
}

function Tile({
  icon: Icon,
  label,
  aside,
  value,
  note,
  tone,
  pushed = false,
  share,
  children,
}: {
  icon: LucideIcon;
  label: string;
  /** Beside the label, in quiet words, which put the value under both at any width. */
  aside?: ReactNode;
  value: string;
  note?: ReactNode;
  /** What its colour says while it holds the next download; none while it doesn't. */
  tone: DoorTone | undefined;
  pushed?: boolean;
  /** How full it is, 0 to 1; none where nothing fills. */
  share?: number | undefined;
  children?: ReactNode;
}) {
  return (
    <li
      aria-current={tone === undefined ? undefined : true}
      className={cn(
        "relative flex min-h-12 min-w-0 overflow-hidden rounded-lg border px-2.5",
        aside === undefined
          ? "flex-wrap items-center justify-between gap-x-2 py-1 @md/limits:flex-col @md/limits:flex-nowrap @md/limits:items-stretch @md/limits:justify-start @md/limits:gap-0 @md/limits:py-1.5"
          : "flex-col py-1.5",
        tone && doorEdge[tone],
      )}
    >
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs",
          tone ? cn("font-medium", doorText[tone]) : "text-muted-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 wrap-break-word">{label}</span>
        </span>
        {aside === undefined ? null : (
          <span className="ms-auto font-normal text-muted-foreground">{aside}</span>
        )}
      </span>
      <span
        className={cn(
          "flex min-h-7 min-w-0 items-center gap-x-1.5 text-sm",
          // Its words are long: what acts on them goes under them in little room.
          aside !== undefined && "flex-wrap",
        )}
      >
        <span
          className={cn(
            "min-w-0 font-medium wrap-break-word tabular-nums",
            pushed && "text-warning",
            tone && tone !== "moves" && doorText[tone],
          )}
        >
          {value}
        </span>
        {note}
        {children === undefined ? null : <span className="-me-1 ms-auto">{children}</span>}
      </span>
      {share === undefined ? null : (
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-muted">
          <span
            className={cn("block h-full", tone ? "bg-primary" : "bg-muted-foreground/60")}
            style={{ inlineSize: `${Math.round(Math.min(1, share) * 100)}%` }}
          />
        </span>
      )}
    </li>
  );
}

/** Try now of the download that waits first at the site, where the core offers it. */
function TryNow({ id }: { id: string }) {
  const t = useTaskNow(id);
  const act = useAct(id);
  const { t: say } = useWords();
  const a = t?.actions.find((k) => k.code === "try_now");
  return a === undefined ? null : (
    <Button
      size="xs"
      variant="outline"
      className="pointer-coarse:h-9"
      onClick={() => void act(a, [], "hold")}
    >
      {say("action.try_now", { defaultValue: a.message })}
    </Button>
  );
}

function DoorTile({
  door,
  label,
  tries,
  silent = false,
}: {
  door: Door;
  /** It is open, but gave no answer. */
  silent?: boolean;
  label: string;
  /** The download whose Try now tries this door; none offers none. */
  tries?: string | undefined;
}) {
  const { t } = useWords();
  const says = useDoorSays();
  return (
    <Tile
      icon={doorIcon[door.is]}
      label={label}
      aside={
        door.is === "closed" ? (
          <>
            {t(door.named ? "queue.line.limits.named" : "queue.line.limits.guess")}{" "}
            <Countdown until={door.until} />
          </>
        ) : undefined
      }
      value={silent && door.is === "open" ? t("queue.line.door.noAnswer") : says(door)}
      tone={door.is === "open" ? undefined : doorTone(door)}
    >
      {door.is === "closed" && tries !== undefined ? <TryNow id={tries} /> : undefined}
    </Tile>
  );
}

export type Numbers = {
  readonly atOnce?: Limit | Count | undefined;
  readonly pause?: Limit | undefined;
  readonly hour?: Limit | Count | undefined;
};
export type Limit = Gate["pause"];
/** Whose numbers: a site's, one account's there, or of all other sites, with what a person set of those. */
export type LimitsOf =
  | { readonly site: Gate["ref"]["site"]; readonly account?: string | undefined }
  | { readonly others: object };
/** A number in words: a pause with its unit, and 0 as what it stands for. */
export const useLimitSays = () => {
  const { t, lang } = useWords();
  return (which: Which, v: number) =>
    which === "pause" && v === 0
      ? t("queue.line.limits.noPause")
      : which === "pause"
        ? new Intl.NumberFormat(lang, {
            style: "unit",
            unit: v >= 60_000 ? "minute" : "second",
            unitDisplay: "short",
            maximumFractionDigits: 1,
          }).format(v >= 60_000 ? v / 60_000 : v / 1000)
        : which === "hour" && v === 0
          ? t("queue.line.limits.noLimit")
          : formatNumber(lang, v);
};
/**
 * What − and + do to the numbers of `of`, `n` as the core last said them: `to` is
 * a press of one, none where it has nowhere to go, and `reset` gives Arroxy's
 * back.  The first press that has an account ask for more than Arroxy would isn't
 * saved before the person says so to `asks`, which stands where the caller puts
 * it.  `now`: the numbers with those pressed that the core has yet to say, so each
 * press shows at once and the next goes on from it.
 */
export const useSetLimits = (of: LimitsOf, n: Numbers) => {
  const { t } = useWords();
  const says = useLimitSays();
  const edit = useEdit();
  const [asked, setAsked] = useState<{
    readonly which: Which;
    readonly from: number;
    readonly to: number;
  }>();
  const [sent, setSent] = useState<Partial<Record<Which, number>>>({});
  // The core says a press within half a second, and one another client overrules never.
  const settled = limitNames.every((k) => sent[k] === undefined || sent[k] === n[k]?.most);
  useEffect(() => {
    if (limitNames.every((k) => sent[k] === undefined)) return;
    const t = setTimeout(() => setSent({}), settled ? 0 : 3000);
    return () => clearTimeout(t);
  }, [sent, settled]);
  // From a reset until the core has said it: a press meanwhile would go on from the
  // numbers it takes back, and an account could be raised with no question.
  const [resetting, setResetting] = useState(false);
  const isBack = limitNames.every((k) => n[k]?.by !== "person");
  useEffect(() => {
    if (!resetting) return;
    const t = setTimeout(() => setResetting(false), isBack ? 0 : 3000);
    return () => clearTimeout(t);
  }, [resetting, isBack]);
  const now: Numbers = { ...n };
  for (const k of limitNames) {
    const [v, most] = [n[k], sent[k]];
    if (v !== undefined && most !== undefined && most !== v.most) {
      const { over: _, ...rest } = v;
      (now as Record<Which, object>)[k] = {
        ...rest,
        most,
        by: "person",
        ...(asksMoreOf(k, most, v.own) ? { over: true } : {}),
      };
    }
  }
  // What asked, which gets the focus back.
  const pressed = useRef<Element>(null);
  const answered = () => {
    setAsked(undefined);
    if (pressed.current instanceof HTMLElement) pressed.current.focus();
  };
  const save = (limits: Partial<Record<Which, number>> | null) => {
    const next = limits === null ? {} : { ...sent, ...limits };
    setSent(next);
    void edit([
      "others" in of
        ? {
            ref: { _tag: "setting", key: "other_sites" },
            patch: { value: limits === null ? null : { ...of.others, ...next } },
          }
        : {
            ref: { _tag: "gate", site: of.site },
            patch: { ...(of.account === undefined ? {} : { account: of.account }), limits },
          },
    ]).then((report) => {
      if (report !== undefined) return;
      setSent({});
      setResetting(false);
    });
  };
  const to = (which: Which, by: 1 | -1) => {
    const v = now[which];
    const next = v && stepped(which, v.most, by);
    return v === undefined || next === undefined || resetting
      ? undefined
      : () => {
          setAsked(undefined);
          if (
            "others" in of ||
            of.account === undefined ||
            !asksMoreOf(which, next, v.own) ||
            asksMoreOf(which, v.most, v.own)
          )
            return save({ [which]: next });
          pressed.current = document.activeElement;
          setAsked({ which, from: v.most, to: next });
        };
  };
  const asks =
    asked === undefined ? undefined : (
      <div
        role="group"
        aria-label={t("queue.line.limits.pushedAccount")}
        className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-warning px-2.5 py-1.5 text-sm"
      >
        <span className="min-w-40 flex-1">{t("queue.line.limits.pushedAccount")}</span>
        {/* It takes the focus, so the keys that asked can answer. */}
        <Button size="sm" variant="outline" autoFocus onClick={answered}>
          {t("queue.line.limits.keep", { number: says(asked.which, asked.from) })}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            answered();
            save({ [asked.which]: asked.to });
          }}
        >
          {t("queue.line.limits.change", { number: says(asked.which, asked.to) })}
        </Button>
      </div>
    );
  const reset = () => {
    setAsked(undefined);
    setResetting(true);
    save(null);
  };
  return { to, reset, asks, now };
};
/** Which of a site's accounts one is: theirs now, or one of those they used before. */
export const accountIs = (accounts: Gate["accounts"], account: string) => {
  const known = accounts.some((a) => a.current === true);
  const its = accounts.filter((a) => !known || a.current !== true);
  const i = its.findIndex((a) => a.account === account);
  return i < 0 || (!known && its.length === 1)
    ? ({ is: "account" } as const)
    : ({ is: known ? "accountBefore" : "accountOf", n: i + 1 } as const);
};
/** What holds the next download, and until when. */
export type Holds = { readonly by: string; readonly until?: string | undefined };

const holdsOf: Readonly<Record<Which, string>> = { atOnce: "full", pause: "pause", hour: "hour" };

function NumberTiles({
  site,
  account,
  n,
  holds,
  sets,
}: {
  site: Gate["ref"]["site"];
  account?: string;
  n: Numbers;
  holds: Holds | undefined;
  /** Whether this core lets a person change them. */
  sets: boolean;
}) {
  const { t, lang, name } = useWords();
  const said = useLimitSays();
  const { to, reset, asks, now } = useSetLimits({ site, account }, n);
  const shown = limitNames.flatMap((which) => {
    const v = now[which];
    return v === undefined ? [] : [{ which, v }];
  });
  const changed = shown.filter(({ v }) => v.most !== v.own);
  const pushed = changed.some(({ v }) => v.over === true);
  // Only what was set for this one goes back here; the rest are of all other sites.
  const mine = shown.some(({ v }) => v.by === "person");
  return (
    <>
      {shown.map(({ which, v }) => {
        const label = t(`queue.line.limits.${which}`);
        const used = "used" in v ? (v as Count).used : undefined;
        const held = holds?.by === holdsOf[which];
        const unlimited = which === "hour" && v.most === 0;
        return (
          <Tile
            key={which}
            icon={limitIcon[which]}
            label={label}
            value={
              used === undefined
                ? said(which, v.most)
                : t("queue.line.limits.of", {
                    used: formatNumber(lang, used),
                    most: said(which, v.most),
                  })
            }
            tone={held ? "moves" : undefined}
            pushed={v.over === true}
            share={used === undefined || unlimited ? undefined : used / Math.max(1, v.most)}
            note={
              held && holds?.until !== undefined ? (
                <Countdown until={holds.until} className="text-muted-foreground" />
              ) : undefined
            }
          >
            {sets ? (
              <Stepper
                what={`${name.site(site)}, ${label}`}
                less={to(which, -1)}
                more={to(which, 1)}
              />
            ) : undefined}
          </Tile>
        );
      })}
      {asks === undefined ? null : <li className="col-span-full">{asks}</li>}
      {sets && (mine || changed.length > 0) ? (
        <li className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          {pushed ? (
            <span className="text-warning">
              {t(
                account === undefined
                  ? "queue.line.limits.pushed"
                  : "queue.line.limits.pushedAccount",
              )}
            </span>
          ) : null}
          <span className="ms-auto tabular-nums">
            {t("queue.line.limits.own", {
              numbers: shown
                .map(({ which, v }) => `${t(`queue.line.limits.${which}`)} ${said(which, v.own)}`)
                .join(" · "),
            })}
          </span>
          {mine ? (
            <Button size="xs" variant="outline" onClick={reset}>
              <RotateCcw aria-hidden />
              {t("queue.line.limits.reset")}
            </Button>
          ) : (
            <span>{t("queue.line.limits.fromOthers")}</span>
          )}
        </li>
      ) : null}
    </>
  );
}

const grid =
  "grid gap-1.5 @md/limits:grid-cols-2 @md/limits:gap-2 @2xl/limits:grid-cols-[1.4fr_1fr_1fr_1fr]";

/**
 * A site's door and numbers, then each account's.  `holds`: what holds the
 * download it is shown for, or the site's next, and `account` whose limit
 * that is, where the core says.  `first`: the download whose Try now tries the site.
 */
export const SiteLimits = memo(function SiteLimits({
  gate,
  holds,
  account,
  first,
  silent = false,
}: {
  gate: Gate;
  holds: Holds | undefined;
  account?: string | undefined;
  first?: string | undefined;
  /** The site gave the download it is shown for no answer. */
  silent?: boolean;
}) {
  const { t } = useWords();
  const go = useGo();
  const { site } = gate.ref;
  const sets = gate.hour !== undefined;
  const shut = accountDoors(gate);
  const out = shut.find((d) => d.is !== "open" && d.account === "anonymous");
  // A limit of an account's own is marked there; without its name it is the site's.
  const ofAccount = gate.accounts.some((a) => a.account === account) && holds?.by !== "full";
  return (
    <div className="@container/limits flex flex-col gap-2">
      <ul className={grid} aria-label={t("queue.line.limits.site")}>
        <DoorTile
          door={doorOf(gate)}
          label={t("queue.line.limits.site")}
          tries={first}
          silent={silent}
        />
        <NumberTiles site={site} n={gate} holds={ofAccount ? undefined : holds} sets={sets} />
      </ul>
      {out === undefined ? null : (
        <ul className={grid}>
          <DoorTile door={out} label={t("queue.line.limits.signedOut")} tries={first} />
        </ul>
      )}
      {gate.accounts.map((a) => {
        const { is, ...which } = accountIs(gate.accounts, a.account);
        const label = t(`queue.line.limits.${is}`, which);
        return (
          <ul key={a.account} className={grid} aria-label={label}>
            <DoorTile
              door={shut.find((d) => d.is !== "open" && d.account === a.account) ?? { is: "open" }}
              label={label}
            />
            <NumberTiles
              site={site}
              account={a.account}
              n={a}
              holds={ofAccount && a.account === account ? holds : undefined}
              sets={sets}
            />
          </ul>
        );
      })}
      {sets ? (
        <Button
          size="xs"
          variant="outline"
          className="self-end pointer-coarse:h-9"
          onClick={() => go("settings", { settings: `limits.${site}` })}
        >
          <SlidersHorizontal aria-hidden />
          {t("queue.line.limits.inSettings")}
        </Button>
      ) : null}
    </div>
  );
});
