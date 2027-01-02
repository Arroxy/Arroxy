// A window of the extension's own, for picking from many: what a page or a
// selection gave, or what one link holds, as Arroxy looks it up.

import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import type { Keeping, Kind, Picking, Several, Thing } from "../kinds.ts";
import { groupName, profileName, shortOf, t, why, whyNot } from "../words.ts";
import { keepCalm } from "./calm.ts";
import { NoteBox } from "./Card.tsx";
import { isOn, type Item, Pick, type Ticks, untouched } from "./Pick.tsx";
import { SignIn } from "./SignIn.tsx";
import { standingWords } from "./standing.ts";
import { ask, useEntries, useTold } from "./store.ts";

export function Window() {
  const pick = useTold("pick");
  const several = useTold("several");
  const note = useTold("note");
  const added = note?.says === "added";
  const title = several?.title ?? pick?.title ?? "";
  useEffect(keepCalm, []);
  useEffect(() => {
    document.title = title === "" ? "Arroxy" : `${title} · Arroxy`;
  }, [title]);
  return (
    <main className="flex h-full flex-col bg-popover font-sans text-sm text-popover-foreground">
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
        <AppMark className="size-5" />
        <h1 className="truncate font-semibold">
          <bdi>
            {title !== "" ? title : t(pick && "signIn" in pick ? "signIn.use" : "pick.title")}
          </bdi>
        </h1>
      </header>
      {pick === undefined ? null : added || several?.is === "taken" ? (
        <Said title={t("pick.taken")} text={t("pick.takenText")}>
          <Button onClick={() => window.close()}>{t("pick.close")}</Button>
        </Said>
      ) : "signIn" in pick ? (
        <SignIn />
      ) : "things" in pick ? (
        pick.things.length ? (
          <Things things={pick.things} all={pick.all === true} unsaid={pick.unsaid === true} />
        ) : (
          <Said title={t("popup.closed")} />
        )
      ) : (
        <Holds pick={pick} s={several} />
      )}
      {note ? (
        <div className="shrink-0 border-t p-2">
          <NoteBox note={note} />
        </div>
      ) : null}
    </main>
  );
}
const Said = ({
  title,
  text,
  waits,
  children,
}: {
  title: string;
  text?: string;
  waits?: boolean;
  children?: ReactNode;
}) => (
  <div
    role="status"
    className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
  >
    {waits ? (
      <Loader2 className="size-5 text-muted-foreground motion-safe:animate-spin" aria-hidden />
    ) : null}
    <div>
      <p className="font-medium">{title}</p>
      {text ? <p className="mt-1 text-muted-foreground">{text}</p> : null}
    </div>
    {children}
  </div>
);

/** The press that downloads, with a profile for all of it where one is picked. */
function Foot({
  label,
  unseen,
  none,
  go,
}: {
  label: string;
  unseen: number;
  none: boolean;
  go: (profile: string | undefined) => void;
}) {
  const groups = useTold("groups");
  const [profile, setProfile] = useState("");
  return (
    <footer className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t p-2 ps-3">
      <label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
        {t("pick.profile")}
        <select
          className="h-8 min-w-0 flex-1 rounded-md border border-field bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
        >
          <option value="">{t("pick.usual")}</option>
          {groups?.map((g) => (
            <optgroup key={g.key} label={groupName(g)}>
              {g.profiles.map((p) => (
                <option key={p.key} value={p.key}>
                  {profileName(p)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {unseen ? (
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("pick.unseen", { count: unseen })}
        </span>
      ) : null}
      <Button disabled={none} onClick={() => go(profile === "" ? undefined : profile)}>
        {label}
      </Button>
    </footer>
  );
}

/** The headings over what a page has; none where all of it is of one sort, unless that is only a guess. */
const headingsOf = (things: ReadonlyArray<Thing>): ((t: Thing) => string) | undefined => {
  const isMeant = (t: Thing) => t.rank === "likely" || t.rank === "maybe";
  const count = things.filter(isMeant).length;
  const isSure = things.some((x) => x.rank === "likely");
  const sort = (t: Thing) =>
    isMeant(t) ? "meant" : t.rank === "whole" ? "whole" : t.kind === "picture" ? "picture" : "more";
  const sorts = new Set(things.map(sort));
  if (sorts.size < 2 && !sorts.has("whole") && (isSure || count === 0)) return undefined;
  const words = {
    meant: isSure ? t("pick.meant") : t("pick.maybe", { count }),
    more: t(count > 0 ? "pick.also" : "popup.here"),
    whole: t("pick.whole"),
    picture: t("pick.picture"),
  };
  return (x) => words[sort(x)];
};
function Things({
  things,
  all,
  unsaid,
}: {
  things: ReadonlyArray<Thing>;
  /** Each is ticked; else only what was likely meant. */
  all: boolean;
  unsaid: boolean;
}) {
  const marks = useTold("marks");
  const [ticks, setTicks] = useState<Ticks>(untouched);
  const [kind, setKind] = useState<Kind | "all">("all");
  const items = useMemo(() => {
    const heading = all ? undefined : headingsOf(things);
    return things.map((x): Item => {
      const m = marks?.[x.link];
      const host = URL.parse(x.link)?.hostname ?? "";
      // What failed, or was several things, isn't in Arroxy.
      const sub =
        m === undefined
          ? host
          : m.is === "failed"
            ? t("pick.failed", { why: shortOf(m, host) })
            : m.is === "several"
              ? shortOf(m, host)
              : t("pick.had");
      return {
        id: x.link,
        title: x.title,
        kind: x.kind,
        secs: x.secs,
        sub,
        kept: (all || x.rank === "likely") && (m === undefined || m.is === "failed"),
        under: heading?.(x),
      };
    });
  }, [things, marks, all]);
  const picked = useMemo(
    () => items.filter((i) => (kind === "all" || i.kind === kind) && isOn(ticks, i)),
    [items, ticks, kind],
  );
  const one = picked.length === 1 ? things.find((x) => x.link === picked[0]!.id) : undefined;
  /** Arroxy looks first at what a whole page holds, in a window that lists it. */
  const whole = one?.rank === "whole" ? one : undefined;
  const look = () => {
    ask({ is: "window", pick: { title: whole!.title, several: whole! } });
    window.close();
  };
  const go = (profile: string | undefined) => {
    const by = new Map(things.map((x) => [x.link, x]));
    ask({
      is: "take",
      things: picked.map((i) => by.get(i.id)!),
      ...(profile === undefined ? {} : { profile }),
    });
  };
  return (
    <Pick
      items={items}
      ticks={ticks}
      setTicks={setTicks}
      kind={kind}
      setKind={setKind}
      top={unsaid ? <p className="text-xs text-muted-foreground">{t("pick.unsaid")}</p> : undefined}
    >
      {(unseen) =>
        whole ? (
          <footer className="flex shrink-0 justify-end border-t p-2">
            <Button onClick={look}>{t("popup.ask")}</Button>
          </footer>
        ) : (
          <Foot
            label={t("pick.download", { count: picked.length })}
            unseen={unseen}
            none={!picked.length}
            go={go}
          />
        )
      }
    </Pick>
  );
}

/** The answer to a list's question, in the contract's form: as little as says it, so what is listed later follows it. */
const keepingOf = (s: Ticks, items: ReadonlyArray<Item>): Keeping => {
  const known = items.filter((i) => s.turned.has(i.id));
  if (s.from === "all") return { allBut: known.map((i) => i.id) };
  if (s.from === "none") return known.map((i) => i.id);
  const but = known.filter((i) => i.kept).map((i) => i.id);
  const also = known.filter((i) => !i.kept).map((i) => i.id);
  return {
    preselected: { ...(but.length ? { but } : {}), ...(also.length ? { also } : {}) },
  };
};
/** Ends the look-up with its window, and Arroxy drops what it had of it. */
const Stop = () => (
  <Button variant="outline" onClick={() => window.close()}>
    {t("way.cancel")}
  </Button>
);
/** After how long a look-up says that it may take longer. */
const LONG_MS = 15_000;
function Looking() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const at = setTimeout(() => setLong(true), LONG_MS);
    return () => clearTimeout(at);
  }, []);
  return (
    <Said waits title={t("pick.looking")} {...(long ? { text: t("pick.long") } : {})}>
      <Stop />
    </Said>
  );
}
function Holds({
  pick,
  s,
}: {
  pick: Extract<Picking, { readonly several: Thing }>;
  s: Several | undefined;
}) {
  const site = URL.parse(pick.several.link)?.hostname.replace(/^www\./, "") ?? "";
  const standing = standingWords(useTold("standing"));
  const privately = useTold("privately") === true;
  const signIn = privately ? undefined : s?.signIn;
  switch (s?.is) {
    case undefined:
    case "opening":
      return standing?.wrong ? (
        <Said title={t("pick.cant")} text={standing.title} />
      ) : (
        <Said waits title={t(s === undefined ? "pick.looking" : "pick.opening")}>
          <Stop />
        </Said>
      );
    case "waits":
      return (
        <Said title={t("pick.waits")} text={why(s.code, site, false)}>
          {signIn ? (
            <Button onClick={() => ask({ is: "signIn", site: signIn.site, task: signIn.task })}>
              {t("row.signIn")}
            </Button>
          ) : null}
          <Button variant={signIn ? "outline" : "default"} onClick={() => ask({ is: "show" })}>
            {t("way.show")}
          </Button>
          <Stop />
        </Said>
      );
    case "left":
      return (
        <Said title={t("pick.left")} text={t("pick.leftText")}>
          <Button onClick={() => ask({ is: "lookAgain" })}>{t("pick.again")}</Button>
        </Said>
      );
    case "looking":
    case "taken":
      return <Looking />;
    case "one":
      return (
        <Said title={t("pick.single")}>
          <Button onClick={() => ask({ is: "answer" })}>{t("pick.singleDownload")}</Button>
        </Said>
      );
    case "no":
      return (
        <Said
          title={t("pick.cant")}
          text={s.refused ? whyNot(s.code ?? "") : why(s.code, site, true)}
        />
      );
    case "asks":
      return <List s={s} />;
  }
}
function List({ s }: { s: Several }) {
  const entries = useEntries();
  const [ticks, setTicks] = useState<Ticks>(untouched);
  const [kind, setKind] = useState<Kind | "all">("all");
  const items = useMemo(
    () =>
      entries.map((e): Item => ({
        id: e.id,
        title: e.title,
        kind: "video",
        secs: e.secs,
        sub: e.had ? t("pick.had") : e.out ? t("pick.out") : e.by,
        kept: e.kept === true,
      })),
    [entries],
  );
  const count = useMemo(() => items.filter((i) => isOn(ticks, i)).length, [items, ticks]);
  const unlisted = s.more === true || s.listing === true;
  /** More than is listed would be downloaded. */
  const rest = unlisted && (ticks.from === "all" || (ticks.from === "kept" && (s.rest ?? 0) > 0));
  const go = (profile: string | undefined) =>
    ask({
      is: "answer",
      keep: keepingOf(ticks, items),
      ...(profile === undefined ? {} : { profile }),
    });
  return (
    <Pick
      items={items}
      ticks={ticks}
      setTicks={setTicks}
      kind={kind}
      setKind={setKind}
      top={
        unlisted || s.stopped ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <span className="min-w-0 flex-1 tabular-nums">
              {s.stopped
                ? t("pick.stopped")
                : s.listing
                  ? t("pick.listing")
                  : s.total === undefined
                    ? ""
                    : t("pick.shown", { listed: s.listed, total: s.total })}
            </span>
            {s.more && !s.listing ? (
              <Button size="xs" variant="outline" onClick={() => ask({ is: "more" })}>
                {t("pick.more")}
              </Button>
            ) : null}
          </div>
        ) : null
      }
    >
      {(unseen) => (
        <Foot
          label={t(rest ? "pick.downloadRest" : "pick.download", { count })}
          unseen={unseen}
          none={count === 0 && !rest}
          go={go}
        />
      )}
    </Pick>
  );
}
