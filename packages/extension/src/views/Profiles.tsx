// The app's profiles, as its own menu lists them, fitted to the room: three
// columns, two in a narrower place, and in a very narrow one the profile
// Arroxy uses here, the person's quick profiles or, where they chose none, those
// used last, and the rest a press further.

import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { iconByCode } from "@/lib/profileIcons";
import { cn } from "@/lib/utils";
import type { Comes, Profile, ProfileGroup } from "../kinds.ts";
import { bytes, groupName, profileName, t } from "../words.ts";
import { useSettings, useTold } from "./store.ts";

/** From how wide on it has three columns, and two. */
const THREE = 560;
const TWO = 398;

const sizeOf = (c: Comes | undefined): string =>
  c === undefined
    ? ""
    : "lacks" in c
      ? t("choose.lacks")
      : t(c.about ? "choose.about" : "choose.size", { size: bytes(c.bytes) });
const lacks = (c: Comes | undefined): boolean => c !== undefined && "lacks" in c;
const press =
  "flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-start outline-none enabled:hover:bg-muted disabled:opacity-60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/40";
const Name = ({ children }: { children: ReactNode }) => (
  <h3 className="px-2 pt-2 pb-0.5 text-xs text-muted-foreground">{children}</h3>
);
const Uses = () => (
  <Check className="size-3.5 shrink-0 text-primary" aria-label={t("choose.uses")} />
);

interface Of {
  readonly groups: ReadonlyArray<ProfileGroup>;
  readonly given: string | undefined;
  readonly comes: { readonly [profile: string]: Comes };
  readonly go: (p: Profile) => void;
}
/** One line: the name, and at its end what it comes to for this video, never cut. */
function Line({ p, given, comes, go }: Omit<Of, "groups"> & { p: Profile }) {
  const Icon = iconByCode(p.icon);
  return (
    <button
      type="button"
      disabled={lacks(comes[p.key])}
      className={cn(press, "min-h-8 py-1")}
      onClick={() => go(p)}
    >
      <Icon className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 truncate font-medium">{profileName(p)}</span>
      {given === p.key ? <Uses /> : null}
      <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
        {sizeOf(comes[p.key])}
      </span>
    </button>
  );
}
function Tile({ p, given, comes, go }: Omit<Of, "groups"> & { p: Profile }) {
  const Icon = iconByCode(p.icon);
  const size = sizeOf(comes[p.key]);
  return (
    <button
      type="button"
      title={profileName(p)}
      disabled={lacks(comes[p.key])}
      className={cn(press, "min-h-8 py-1", given === p.key && "bg-primary/10")}
      onClick={() => go(p)}
    >
      <Icon className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="line-clamp-2 min-w-0 font-medium wrap-anywhere">{profileName(p)}</span>
          {given === p.key ? <Uses /> : null}
        </span>
        {size ? (
          <span className="block text-xs text-muted-foreground tabular-nums">{size}</span>
        ) : null}
      </span>
    </button>
  );
}
function Short(of: Of) {
  const [all, setAll] = useState(false);
  const { recent } = useSettings();
  const flat = of.groups.flatMap((g) => g.profiles);
  const first = flat.find((p) => p.key === of.given);
  const listed = (keys: ReadonlyArray<string>) =>
    keys.flatMap((k) => flat.find((p) => p.key === k) ?? []);
  const quick = listed(useTold("quick") ?? []);
  const isQuick = quick.length > 0;
  const more = (isQuick ? quick : listed(recent)).filter((p) => p.key !== of.given);
  if (all || (!first && !more.length))
    return (
      <>
        {all ? (
          <button
            type="button"
            className={cn(press, "h-8 font-medium")}
            onClick={() => setAll(false)}
          >
            <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
            {t("choose.all")}
          </button>
        ) : null}
        {of.groups.map((g) => (
          <section key={g.key} aria-label={groupName(g)}>
            <Name>{groupName(g)}</Name>
            {g.profiles.map((p) => (
              <Line key={p.key} p={p} {...of} />
            ))}
          </section>
        ))}
      </>
    );
  return (
    <>
      {first ? <Line p={first} {...of} /> : null}
      {more.length && !isQuick ? <Name>{t("choose.last")}</Name> : null}
      {more.map((p) => (
        <Line key={p.key} p={p} {...of} />
      ))}
      <button
        type="button"
        className={cn(press, "mt-1 h-8 text-muted-foreground")}
        onClick={() => setAll(true)}
      >
        {t("choose.all")}
        <ChevronRight className="ms-auto size-4 shrink-0 rtl:rotate-180" aria-hidden />
      </button>
    </>
  );
}

export function Profiles({ go }: { go: (p: Profile) => void }) {
  const groups = useTold("groups");
  const given = useTold("given")?.key;
  const comes = useTold("comes") ?? {};
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const seen = new ResizeObserver(() => setWide(el.clientWidth));
    setWide(el.clientWidth);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const columns = wide >= THREE ? 3 : wide >= TWO ? 2 : 1;
  const of = { groups: groups ?? [], given, comes, go };
  return (
    <div
      ref={box}
      data-list
      data-columns={columns}
      aria-busy={groups === undefined}
      className="min-h-0 flex-1 overflow-y-auto p-1.5"
    >
      {groups === undefined ? (
        <div
          className={cn("gap-x-2 p-2", columns > 1 && (columns > 2 ? "columns-3" : "columns-2"))}
        >
          <span className="sr-only" role="status">
            {t("choose.waiting")}
          </span>
          {Array.from({ length: 12 }, (_, n) => (
            <Skeleton key={n} className="mb-3 h-5 w-full" />
          ))}
        </div>
      ) : columns === 1 ? (
        <Short {...of} />
      ) : (
        <div className={cn("gap-x-1", columns === 3 ? "columns-3" : "columns-2")}>
          {of.groups.map((g) => (
            <section key={g.key} aria-label={groupName(g)} className="break-inside-avoid">
              <Name>{groupName(g)}</Name>
              {g.profiles.map((p) => (
                <Tile key={p.key} p={p} {...of} />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
