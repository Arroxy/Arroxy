// Settings' page Profiles for links: which profile a link gets, as one list
// read from the top, the sites' lines, then the kinds of link's, then
// Everything else, and under it the two lines for a link that profile takes
// nothing of.  Its lines and their changes are view/links.ts's.
import { type ReactNode, useEffect, useRef } from "react";
import {
  ArrowLeft,
  AudioLines,
  Globe,
  Images,
  Link2,
  type LucideIcon,
  Music,
  Podcast,
  X,
} from "lucide-react";
import { Hinted } from "@/components/hint";
import { useFind, useFound } from "@/components/find";
import { Group } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { SiteProfileActions, useForget } from "@/screens/signins/SiteProfiles";
import { useStore } from "@/store";
import { type Line, type Links, useLinks } from "@/view/links";
import type { LineId } from "@/view/siteProfile";
import { useGo } from "@/view/nav";
import { profileName, shownProfilesOf } from "@/view/profile";

const icons: { readonly [id: string]: LucideIcon } = {
  music: Music,
  podcasts: Podcast,
  pictures: Images,
  sound: AudioLines,
  yours: Link2,
};
const ASK = "ask";

/** A line's profile: every one the pickers show, and for a link with one thing, Ask me. */
function PickProfile({
  line,
  asks,
  onPick,
  nameOf,
}: {
  line: Line;
  asks: boolean;
  onPick: (to: string) => void;
  nameOf: Links["nameOf"];
}) {
  const s = useStore();
  const x = useText();
  const value = asks && !line.on ? ASK : line.profile;
  return (
    <Select value={value} onValueChange={(v) => v !== null && v !== value && onPick(v as string)}>
      <SelectTrigger
        size="sm"
        aria-label={x.t("links.profileFor", { line: line.name })}
        className="w-44"
      >
        <SelectValue>{value === ASK ? x.t("links.askMe") : nameOf(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {asks ? (
          <>
            <SelectItem value={ASK}>{x.t("links.askMe")}</SelectItem>
            <SelectSeparator />
          </>
        ) : null}
        {shownProfilesOf(s.profiles).map((p) => (
          <SelectItem key={p.ref.key} value={p.ref.key}>
            {profileName(x.t, p)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One line: what it is about, its profile, and where it has them its switch and its ✕. */
function LineRow({
  line,
  hint,
  asks = false,
  marked,
  first,
  links,
  onRemove,
}: {
  line: Line;
  hint?: string | undefined;
  /** It is a link's with one thing: off, Arroxy asks. */
  asks?: boolean;
  marked: boolean;
  /** The first of the marked ones, which takes the place in sight and the focus. */
  first: boolean;
  links: Links;
  onRemove?: () => void;
}) {
  const x = useText();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!marked || !el) return;
    if (first) {
      el.scrollIntoView({ block: "center" });
      el.querySelector<HTMLElement>("[role=combobox]")?.focus({ preventScroll: true });
    }
    el.classList.add("bg-primary/10");
    const t = setTimeout(() => el.classList.remove("bg-primary/10"), 2500);
    return () => {
      clearTimeout(t);
      el.classList.remove("bg-primary/10");
    };
  }, [marked, first]);
  const found = useFound(line.name, {
    hint,
    also: line.id === "yours" ? x.t("settings.also.profile") : undefined,
  });
  const switches = !asks && line.id !== "yours";
  const Icon = icons[line.id] ?? Globe;
  const under = line.gone
    ? x.t("links.gone", { profile: links.nameOf(line.profile) })
    : switches && !line.on
      ? x.t("links.lineOff")
      : hint;
  return (
    <div
      ref={row}
      {...found}
      data-found={line.name}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm transition-colors"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 basis-40">
        <p className={cn("font-medium", !line.on && !asks && "text-muted-foreground")}>
          <bdi>{line.name}</bdi>
        </p>
        {under ? (
          <p className={cn("text-xs", line.gone ? "text-warning" : "text-muted-foreground")}>
            {under}
          </p>
        ) : null}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-3">
        <PickProfile
          line={line}
          asks={asks}
          nameOf={links.nameOf}
          onPick={(to) =>
            void links.set(
              line.id,
              to === ASK
                ? { on: false }
                : line.id === "yours"
                  ? { profile: to }
                  : // A line that is off stays off as its profile changes, but one whose profile
                    // was gone, which only that kept off.
                    { profile: to, on: asks || line.on || line.gone },
            )
          }
        />
        <div className="flex w-17 shrink-0 items-center justify-end gap-2">
          {switches ? (
            <Switch
              size="sm"
              checked={line.on}
              disabled={line.gone}
              onCheckedChange={(on) => void links.set(line.id, { on })}
              aria-label={x.t("links.use", { line: line.name })}
            />
          ) : null}
          {onRemove ? (
            <Hinted
              hint={x.t("links.remove", { line: line.name })}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t("links.remove", { line: line.name })}
                  onClick={onRemove}
                />
              }
            >
              <X aria-hidden />
            </Hinted>
          ) : switches ? (
            <span className="size-7 shrink-0" aria-hidden />
          ) : null}
        </div>
      </div>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="px-1 text-xs text-muted-foreground">{children}</p>
);

/** `lines`: those a link here marks; `from`: the profile whose page led here. */
export function LinksPage({
  lines = [],
  from,
}: {
  lines?: ReadonlyArray<LineId> | undefined;
  from?: string | undefined;
}) {
  const x = useText();
  const links = useLinks();
  const forget = useForget();
  const go = useGo();
  const finding = useFind() !== "";
  const give = useRef<HTMLButtonElement>(null);
  const { one, off, nameOf } = links;
  const row = (line: Line, more: { hint?: string; asks?: boolean; onRemove?: () => void } = {}) => (
    <LineRow
      key={line.id}
      line={line}
      links={links}
      marked={lines.includes(line.id)}
      first={lines[0] === line.id}
      {...more}
    />
  );
  const rest = row(
    links.lineOf("yours")!,
    one
      ? {}
      : {
          hint: links.usual
            ? x.t("links.restHintUsual", { profile: nameOf(links.usual) })
            : x.t("links.restHint"),
        },
  );
  const only = (
    <Group
      title={x.t("links.only")}
      hint={x.t(links.only.some((l) => l.on) ? "links.onlyHint" : "links.onlyAsks")}
    >
      {links.only.map((l) => row(l, { hint: x.t(`links.hint.${l.id}`), asks: true }))}
    </Group>
  );
  return (
    <>
      {finding ? null : (
        <div className="flex flex-col gap-3">
          {from === undefined ? null : (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => go("profiles", { profile: from })}
            >
              <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
              {x.t("links.backTo", { profile: nameOf(from) })}
            </Button>
          )}
          <p className="px-1 text-sm text-muted-foreground">
            {x.t(one ? "links.introOne" : "links.intro")}
          </p>
          <ToggleGroup
            variant="outline"
            size="sm"
            aria-label={x.t("links.how")}
            value={[one ? "one" : "link"]}
            onValueChange={(v) => v[0] !== undefined && void links.setOne(v[0] === "one")}
          >
            <ToggleGroupItem value="link">{x.t("links.byLink")}</ToggleGroupItem>
            <ToggleGroupItem value="one">{x.t("links.oneProfile")}</ToggleGroupItem>
          </ToggleGroup>
          {off && !one ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/60 px-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1 basis-72">
                <p className="font-medium">{x.t("links.offTitle")}</p>
                <p className="text-xs text-muted-foreground">
                  {x.t("links.offText", {
                    sites: links.sites.some((l) => l.on) ? "yes" : "no",
                    profile: nameOf(links.rest),
                  })}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void links.turnOn()}>
                {x.t("links.turnOn")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {one ? (
        <Group title={x.t("links.everyLink")}>{rest}</Group>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {links.sites.length ? (
              <Group title={x.t("links.sites")}>
                {links.sites.map((l) =>
                  row(l, {
                    onRemove: () => {
                      // Its row goes, and the focus in it.
                      give.current?.focus();
                      void forget([{ key: l.id.slice(5), host: l.name }]);
                    },
                  }),
                )}
              </Group>
            ) : finding ? null : (
              <section className="flex flex-col gap-1">
                <h2 className="px-1 text-base font-semibold">{x.t("links.sites")}</h2>
                <Note>{x.t("links.noSites")}</Note>
              </section>
            )}
            {finding ? null : <SiteProfileActions giveRef={give} />}
          </div>
          <Group title={x.t("links.kinds")}>
            {links.kinds.map((l) => row(l, { hint: x.t(`links.hint.${l.id}`) }))}
          </Group>
          <Group title={x.t("links.rest")}>{rest}</Group>
        </>
      )}
      {only}
      {finding ? null : <Note>{x.t("links.files")}</Note>}
    </>
  );
}
