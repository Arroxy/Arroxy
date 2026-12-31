// How fast Arroxy goes at each site: a row for each with limits of its own, its
// accounts under it, then the one all other sites go by, over those that do.  A
// person may have asked hundreds of sites, so these stay folded and come some at
// a time; a search looks through all of them.
import { ChevronDown, ChevronRight } from "lucide-react";
import { memo, type ReactNode, useMemo, useRef, useState } from "react";
import { Countdown } from "@/components/countdown";
import { useFind } from "@/components/find";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText, useWords } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  accountIs,
  doorText,
  limitIcon,
  limitNames,
  type Limit,
  type LimitsOf,
  type Numbers,
  Stepper,
  useDoorSays,
  useLimitSays,
  useSetLimits,
  type Which,
} from "@/screens/queue/SiteLimits";
import { useEveryGate, useStore } from "@/store";
import { type Door, doorOf, doorTone, type Gate } from "@/view/queueSites";
import { fitsAlone } from "@arroxy/client/find";
import { asksMoreOf } from "@arroxy/contract/values";

// How many of those that go by the numbers of all other sites show at first, and more on each press.
const SOME = 50;

/** The site a link or a search leads to, by its key or name: a new object each time, which shows it even where it was folded away since. */
export type LedSite = { readonly site: string } | undefined;

export function SiteLimitsPage({ led }: { led: LedSite }) {
  const x = useWords();
  const [gates, coming] = useEveryGate();
  const q = useFind();
  const finding = q !== "";
  // Where each site stood when the page first showed it: a press on − or + gives
  // it limits of its own, and its row must not leave from under the pointer.
  const folded = useRef(new Map<string, boolean>()).current;
  const { own, rest } = useMemo(() => {
    const byName = gates
      .map((g) => ({ g, name: x.name.site(g.ref.site) }))
      .toSorted((a, b) => a.name.localeCompare(b.name, x.lang));
    const follows = ({ g }: { g: Gate }) => {
      const { site: key } = g.ref;
      if (!folded.has(key))
        folded.set(
          key,
          g.shared === true &&
            g.accounts.length === 0 &&
            limitNames.every((k) => g[k]?.by !== "person"),
        );
      return folded.get(key) === true;
    };
    return { own: byName.filter((s) => !follows(s)), rest: byName.filter(follows) };
  }, [gates, x, folded]);
  // A search draws only those whose name it fits: hidden rows of hundreds would slow each letter.
  const found = useMemo(
    () => (q === "" ? rest : rest.filter((s) => fitsAlone(q, { name: s.name, section: "" }))),
    [q, rest],
  );
  const at =
    led === undefined
      ? -1
      : rest.findIndex((s) => s.g.ref.site === led.site || s.name === led.site);
  // How many the person had shown, until another is led to.
  const [asked, setAsked] = useState<{
    readonly led: LedSite;
    readonly count: number;
  }>();
  const count = asked?.led === led ? asked?.count : undefined;
  const setCount = (n: number) => setAsked({ led, count: n });
  // Those asked for, and as many as the one a link is about needs.
  const shown = finding
    ? Math.max(SOME, count ?? 0)
    : (count ?? (at < 0 ? 0 : Math.max(SOME, at + 1)));
  return (
    <div className="@container/page flex flex-col gap-8">
      {finding ? null : (
        <div className="-mb-4 flex flex-col gap-2 px-1 text-sm text-muted-foreground">
          <p>{x.t("settings.limits.hint")}</p>
          <p>{x.t("settings.limits.accounts")}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            {limitNames.map((k) => (
              <div key={k} className="contents">
                <dt className="font-medium text-foreground">{x.t(`queue.line.limits.${k}`)}</dt>
                <dd>{x.t(`settings.limits.${k}`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {/* A link to a site's row waits for it (SettingsScreen.tsx). */}
      <section aria-busy={coming || undefined} className="contents">
        <Group title={x.t("settings.limits.sites")}>
          {own.map(({ g, name }) => (
            <SiteRows key={g.ref.site} g={g} name={name} />
          ))}
        </Group>
        <Group title={x.t("settings.limits.others")}>
          <OthersRow />
          {rest.length === 0 || finding ? null : (
            <Button
              variant="ghost"
              className="h-auto min-h-11 w-full justify-start gap-2 rounded-none px-4 py-2 font-normal"
              aria-expanded={shown > 0}
              onClick={() => setCount(shown > 0 ? 0 : SOME)}
            >
              {shown > 0 ? (
                <ChevronDown aria-hidden />
              ) : (
                <ChevronRight aria-hidden className="rtl:-scale-x-100" />
              )}
              {x.t("settings.limits.follow", { count: rest.length })}
            </Button>
          )}
          {found.slice(0, shown).map(({ g, name }) => (
            <SiteRows key={g.ref.site} g={g} name={name} />
          ))}
          {shown > 0 && shown < found.length ? (
            <div className="px-4 py-2">
              <Button size="sm" variant="outline" onClick={() => setCount(shown + SOME)}>
                {x.t("queue.line.showMore")}
                <span className="text-muted-foreground tabular-nums">
                  {formatNumber(x.lang, found.length - shown)}
                </span>
              </Button>
            </div>
          ) : null}
        </Group>
      </section>
    </div>
  );
}

const SiteRows = memo(function SiteRows({ g, name }: { g: Gate; name: string }) {
  const x = useWords();
  const { site } = g.ref;
  const door = doorOf(g);
  return (
    <>
      <LimitRow of={{ site }} label={name} n={g} shared={g.shared} hint={<Shut door={door} />} />
      {g.accounts.map((a) => {
        const { is, ...which } = accountIs(g.accounts, a.account);
        return (
          <LimitRow
            key={a.account}
            of={{ site, account: a.account }}
            label={x.t(`settings.limits.${is}`, { site: name, ...which })}
            n={a}
            hint={x.t("settings.limits.accountHint")}
          />
        );
      })}
    </>
  );
});

/** What a site that takes no requests now did, and when Arroxy tries again; nothing of an open one. */
function Shut({ door }: { door: Door }) {
  const says = useDoorSays();
  return door.is === "open" ? null : (
    <span className={cn("flex flex-wrap gap-x-1.5", doorText[doorTone(door)])}>
      {says(door)}
      {door.is === "closed" ? <Countdown until={door.until} /> : null}
    </span>
  );
}

function OthersRow() {
  const s = useStore();
  const x = useText();
  const r = s.settings.find((q) => q.ref.key === "other_sites");
  if (r === undefined) return null;
  const set = ((r.spec as { value?: unknown }).value ?? {}) as Partial<Record<Which, number>>;
  const own = r.shipped as Readonly<Record<Which, number>>;
  const of = (k: Which): Limit => {
    const most = set[k] ?? own[k];
    return {
      most,
      own: own[k],
      ...(asksMoreOf(k, most, own[k]) ? { over: true } : {}),
      ...(set[k] === undefined ? {} : { by: "person" }),
    };
  };
  return (
    <LimitRow
      of={{ others: set }}
      label={x.t("settings.limits.others")}
      n={{ atOnce: of("atOnce"), pause: of("pause"), hour: of("hour") }}
      hint={x.t("settings.limits.othersHint")}
    />
  );
}

/** The three numbers of `of`, each with its − and +, what more may cost, and the way back to Arroxy's own. */
function LimitRow({
  of,
  label,
  n: said,
  shared,
  hint,
}: {
  of: LimitsOf;
  label: string;
  n: Numbers;
  /** Without numbers of its own it goes by those of all other sites. */
  shared?: true | undefined;
  hint: ReactNode;
}) {
  const x = useWords();
  const says = useLimitSays();
  const { to, reset, asks, now: n } = useSetLimits(of, said);
  const over = limitNames.some((k) => n[k]?.over === true);
  const mine = limitNames.some((k) => n[k]?.by === "person");
  const account = "account" in of && of.account !== undefined;
  return (
    <Row
      label={label}
      hint={
        <>
          {hint}
          {over ? (
            <span className="block text-warning">
              {x.t(account ? "queue.line.limits.pushedAccount" : "queue.line.limits.pushed")}
            </span>
          ) : null}
        </>
      }
      also={limitNames.map((k) => x.t(`queue.line.limits.${k}`)).join(" ")}
      reset={
        mine
          ? {
              label: x.t(shared ? "settings.limits.resetShared" : "settings.limits.reset", {
                name: label,
              }),
              onReset: reset,
            }
          : undefined
      }
    >
      <div className="flex w-full flex-col @xl/page:w-auto @xl/page:flex-row @xl/page:gap-3">
        {limitNames.map((k) => {
          const v = n[k];
          if (v === undefined) return null;
          const Icon = limitIcon[k];
          const word = x.t(`queue.line.limits.${k}`);
          return (
            <span
              key={k}
              className={cn(
                "flex items-center gap-2 @xl/page:flex-col @xl/page:items-stretch @xl/page:gap-0",
                // A count at once is a digit; the others need room for their words.
                k === "atOnce" ? "@xl/page:w-24" : "@xl/page:w-32",
              )}
            >
              <span className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground">
                <Icon className="size-3.5" aria-hidden />
                {word}
              </span>
              <span className="flex items-center gap-1">
                <span
                  title={says(k, v.most)}
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm font-medium tabular-nums",
                    v.over === true && "text-warning",
                  )}
                >
                  {says(k, v.most)}
                </span>
                <Stepper what={`${label}, ${word}`} less={to(k, -1)} more={to(k, 1)} />
              </span>
            </span>
          );
        })}
      </div>
      {asks}
    </Row>
  );
}
