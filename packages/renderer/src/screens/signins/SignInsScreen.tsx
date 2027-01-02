// Sites: one row per site the user set, as the core lists them (its
// sign-ins' list holds a site signed in, signed out by the site, or with a
// source, a use or a profile of its own), each with its profile and, in
// its options, where its sign-in comes from, when downloads use it and its
// ways in and out. Every other site Arroxy knows a sign-in for is a search
// away in "Sign in to a site…". A sign-in as the core keeps it (never its
// values). Signing in is a person's action: the desktop app opens Explore
// at the page the core names. Sign-in options are core settings for every
// site, which Settings' search finds too.
import { useEffect, useRef, useState } from "react";
import { ChevronRight, CircleUser, MoreHorizontal, Plus, Settings2, Signpost } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { codeKey } from "@arroxy/client/text";
import { GlobalSignInMode, SignInUse } from "@arroxy/contract/values";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Group, Page } from "@/components/page";
import { useFound } from "@/components/find";
import { Hinted } from "@/components/hint";
import { Mascot } from "@/components/mascot";
import {
  type Action,
  type Fill,
  type SignIn,
  type WriteReport,
  useEnumMessages,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { CookiesFileHelp } from "@/components/cookies-file-help";
import { NoticeLine } from "@/components/notice";
import { SettingRow, settingValue } from "@/screens/settings/SettingsScreen";
import { useAct, useActionText } from "@/view/action";
import { useEdit } from "@/view/edit";
import { isFromExtension } from "@/view/extension";
import { reportNotices } from "@/view/report";
import { useGo } from "@/view/nav";
import { ExploreData } from "./ExploreData";
import { useShowLinks } from "@/view/links";
import { SiteProfile } from "./SiteProfiles";

/** A sign-in source in words: the window's, else the core's own English for one a newer core adds. */
function useModeName(modes: ReadonlyArray<string> = []) {
  const x = useText();
  // The core's words are asked for only when a source has none of the window's.
  const served = useEnumMessages(modes.some((m) => !x.has(`signIns.mode.${m}`)));
  return (m: string) =>
    x.t(`signIns.mode.${m}`, { defaultValue: served?.get("SignInMode")?.get(m) ?? m });
}

/**
 * Where a sign-in comes from: `inherit` (a site's "Default (…)", the empty
 * value, whose box shows the value alone) first, then the sources, then
 * Never, each group after a separator, in a list below the box as wide as
 * its longest item. Picking `inherit` hands `onChange` the empty value,
 * which the caller sends as unset. Which modes there are is the core's: a
 * site's record lists them, and the `sign_in_mode` setting's record those
 * every site may share.
 */
function ModePicker({
  value,
  modes,
  inherit,
  label,
  disabled,
  onChange,
}: {
  value: string;
  modes: ReadonlyArray<string>;
  /** What the site follows while it has no source of its own, in words. */
  inherit?: string;
  label: string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  const x = useText();
  const name = useModeName(modes);
  const sources = modes.filter((m) => m !== "off");
  const never = modes.includes("off");
  const items = [
    ...(inherit === undefined ? [] : [{ value: "", label: inherit }]),
    ...modes.map((m) => ({ value: m, label: name(m) })),
  ];
  return (
    <Select
      value={value}
      onValueChange={(v) => onChange(String(v ?? ""))}
      disabled={disabled}
      items={items}
    >
      <SelectTrigger size="sm" className="w-fit min-w-44" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={false}
        align="start"
        className="w-auto min-w-(--anchor-width)"
      >
        {inherit === undefined ? null : (
          <>
            <SelectItem value="">{x.t("signIns.default", { value: inherit })}</SelectItem>
            <SelectSeparator />
          </>
        )}
        <SelectGroup aria-label={x.t("signIns.sourcesList")}>
          {sources.map((m) => (
            <SelectItem key={m} value={m}>
              {name(m)}
            </SelectItem>
          ))}
        </SelectGroup>
        {never ? (
          <>
            <SelectSeparator />
            <SelectItem value="off">{name("off")}</SelectItem>
          </>
        ) : null}
      </SelectContent>
    </Select>
  );
}

/**
 * Sites; `at`, a site whose row shows, scrolled to and marked a moment, its
 * options open; `search`, Sign in to a site… open.
 */
export function SignInsScreen({ at, search }: { at?: string | undefined; search?: boolean }) {
  const s = useStore();
  const showLinks = useShowLinks();
  const x = useText();
  const [options, setOptions] = useState(false);
  // The site a sign-in's Sign in on Sites names shows its row, set or not.
  const asked =
    at === undefined || s.signIns.some((r) => r.ref.site === at)
      ? undefined
      : s.allSignIns.find((r) => r.ref.site === at);
  const rows = asked === undefined ? s.signIns : [asked, ...s.signIns];
  const empty = rows.length === 0;
  // One search, whichever of its two buttons shows, so it neither closes
  // nor opens again as the list empties or fills.
  const [searching, setSearching] = useState(search === true);
  // A row that leaves with focus in it, such as one set back to Default,
  // leaves focus on the list's first options button, else on Give a site a
  // profile….
  const body = useRef<HTMLDivElement>(null);
  const count = useRef(rows.length);
  useEffect(() => {
    const left = rows.length < count.current;
    count.current = rows.length;
    if (!left || document.activeElement !== document.body) return;
    const to =
      body.current?.querySelector<HTMLElement>("[data-options]") ??
      body.current?.querySelector<HTMLElement>("[data-give-profile]");
    to?.focus();
  }, [rows.length]);
  return (
    <Page
      title={x.t("signIns.title")}
      actions={
        <>
          {/* On a phone's width, its icon alone, so the screen's name keeps its room. */}
          <Button size="sm" variant="outline" onClick={() => setOptions(true)}>
            <Settings2 aria-hidden className="sm:hidden" />
            <span className="max-sm:sr-only">{x.t("signIns.sources")}</span>
          </Button>
          {empty ? null : <SignInToSite open={searching} onOpen={setSearching} />}
        </>
      }
    >
      <div ref={body} className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
        {/* Empty or not, Give a site a profile… stays one control in one place,
            so focus stays on it when Remove all empties the list. */}
        <div className={cn("flex flex-col gap-4", empty && "items-center gap-3 py-16 text-center")}>
          {empty ? <Mascot pose="hi" className="h-24" /> : null}
          {empty ? <p className="text-sm font-medium">{x.t("signIns.empty")}</p> : null}
          {empty ? (
            <p className="max-w-md text-sm text-muted-foreground">{x.t("signIns.emptyHint")}</p>
          ) : null}
          {empty ? null : (
            <ul className="divide-y rounded-lg border">
              {rows.map((r) => (
                <SignInRow key={r.ref.site} r={r} shown={r.ref.site === at} />
              ))}
            </ul>
          )}
          <div className={cn("flex flex-wrap gap-2", empty && "mt-1 justify-center")}>
            {empty ? <SignInToSite primary open={searching} onOpen={setSearching} /> : null}
            <Button variant="outline" size="sm" onClick={() => showLinks()}>
              <Signpost aria-hidden />
              {x.t("links.open")}
            </Button>
          </div>
        </div>
        <ExploreData />
      </div>
      <Dialog open={options} onOpenChange={setOptions}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{x.t("signIns.sourcesTitle")}</DialogTitle>
            <DialogDescription>{x.t("signIns.sourcesHint")}</DialogDescription>
          </DialogHeader>
          <SignInOptions />
          <DialogFooter>
            <Button onClick={() => setOptions(false)}>{x.t("common.done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

/**
 * A site's sign-in actions as buttons: its ways in, and out of what Explore
 * signed in unless `waysIn`, which leaves the way out to the site's row.
 */
function SignInActions({
  r,
  site,
  size,
  waysIn,
  after,
}: {
  r: SignIn;
  site: string;
  size: "xs" | "sm";
  waysIn?: boolean;
  after?: () => void;
}) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  // What a sign-out's report says beyond the row's own change. The other
  // actions happen at the site and send no call.
  const sayAfterSignOut = (report: WriteReport | undefined) => {
    const lines = reportNotices(report);
    if (lines.length)
      s.toast({
        key: r.maybeVisit ? "signIns.cookiesRemoved" : "signIns.signedOut",
        values: { site },
        lines: lines.map((n) => ({ ...n, kind: "notice" as const })),
      });
  };
  return (
    <>
      {/* Sign in on Sites is this screen itself. */}
      {r.actions
        .filter((a) => a.code !== "sign_in_in_window" && !(waysIn && a.code === "remove"))
        .map((a) => (
          <Button
            key={a.code}
            size={size}
            variant={a.code === "remove" ? "destructive" : "outline"}
            // A long label, such as a cookies file's way to another account,
            // wraps inside its popover instead of running past it.
            className={cn(
              "h-auto max-w-full py-1 text-start whitespace-normal [overflow-wrap:anywhere]",
              size === "xs" ? "min-h-6" : "min-h-8",
            )}
            onClick={() => {
              after?.();
              void act(a).then((report) => a.code === "remove" && sayAfterSignOut(report));
            }}
          >
            {r.maybeVisit && a.code === "remove"
              ? x.t("signIns.removeCookies")
              : x.t(`signIns.action.${a.code}`, { defaultValue: label(a) })}
          </Button>
        ))}
      {!waysIn && r.actions.some((a) => a.code === "pick_cookies_file") ? (
        <CookiesFileHelp />
      ) : null}
    </>
  );
}

/**
 * "Sign in to a site…": every site Arroxy knows a sign-in for, found by its
 * name or a host, each with its ways in, and its name opening its row with
 * its options, where its source is picked; in the desktop app, Explore for
 * a site the list doesn't name. Open while `open`, which the screen keeps.
 */
function SignInToSite({
  primary,
  open,
  onOpen: setOpen,
}: {
  primary?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const [find, setFind] = useState("");
  const q = find.trim().toLocaleLowerCase();
  const shown = s.allSignIns
    .map((r) => ({ r, name: x.name.site(r.ref.site) }))
    .filter(
      ({ r, name }) =>
        q === "" || [name, ...r.hosts].some((t) => t.toLocaleLowerCase().includes(q)),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name, x.lang));
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setFind("");
      }}
    >
      <PopoverTrigger render={<Button size="sm" variant={primary ? "default" : "outline"} />}>
        {x.t("signIns.signInTo")}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(28rem,calc(100vw-2rem))] gap-2 p-2">
        <PopoverHeader className="px-1 pt-1">
          <PopoverTitle>{x.t("signIns.signInToTitle")}</PopoverTitle>
          <PopoverDescription>{x.t("signIns.spareAccount")}</PopoverDescription>
        </PopoverHeader>
        <Input
          autoFocus
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={x.t("signIns.findSite")}
          aria-label={x.t("signIns.findSite")}
          dir="auto"
        />
        <ul className="max-h-72 overflow-y-auto" aria-label={x.t("signIns.title")}>
          {shown.map(({ r, name }) => (
            <li
              key={r.ref.site}
              className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 text-sm"
            >
              <span className="min-w-28 flex-1">
                <Button
                  variant="outline"
                  size="xs"
                  className="h-auto min-h-6 max-w-full py-1 text-start text-sm whitespace-normal [overflow-wrap:anywhere]"
                  onClick={() => {
                    setOpen(false);
                    go("signIns", { site: r.ref.site });
                  }}
                >
                  <bdi>{name}</bdi>
                  <ChevronRight data-icon="inline-end" className="rtl:-scale-x-100" aria-hidden />
                </Button>
              </span>
              <span className="flex flex-wrap gap-1">
                <SignInActions r={r} site={name} size="xs" waysIn after={() => setOpen(false)} />
              </span>
            </li>
          ))}
          {shown.length === 0 ? (
            <li className="px-2 py-3 text-sm text-muted-foreground" role="status">
              {x.t("signIns.noSiteMatches")}
            </li>
          ) : null}
        </ul>
        {/* Once under them all, not beside each site's button. */}
        {shown.some(({ r }) => r.actions.some((a) => a.code === "pick_cookies_file")) ? (
          <div className="px-1">
            <CookiesFileHelp />
          </div>
        ) : null}
        {s.explore ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              setOpen(false);
              // Whatever site Explore was opened for before is done with.
              void s.explore?.do({ _tag: "endSignIn" });
              go("explore");
            }}
          >
            <Plus aria-hidden />
            {x.t("signIns.another")}
          </Button>
        ) : (
          <p className="px-1 text-xs text-muted-foreground">{x.t("signIns.desktopOnly")}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * One site the user set: its name, its sign-in's state in words and what it
 * does apart from every site, its profile, and behind "…" its options and
 * its ways in and out. A site Sign in on Sites names opens with them shown.
 */
function SignInRow({ r, shown }: { r: SignIn; shown: boolean }) {
  const s = useStore();
  const edit = useEdit();
  const x = useText();
  const act = useAct();
  const site = x.name.site(r.ref.site);
  const row = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState(shown);
  // A notice's action, such as Dismiss, takes its button away once the
  // record changes: focus stays in the row, on its options.
  const fromNotice = useRef(false);
  const runNotice = (a: Action, fills?: ReadonlyArray<Fill>) => {
    fromNotice.current = true;
    return act(a, fills);
  };
  useEffect(() => {
    const el = row.current;
    if (!shown || !el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("bg-primary/10");
    setOpen(true);
    const t = setTimeout(() => el.classList.remove("bg-primary/10"), 1500);
    return () => clearTimeout(t);
  }, [shown]);
  useEffect(() => {
    const el = row.current;
    // Only once the button took focus with it, never from where the user went.
    if (!fromNotice.current || !el || document.activeElement !== document.body) return;
    fromNotice.current = false;
    el.querySelector<HTMLElement>("[data-options]")?.focus();
  }, [r.notices]);
  // What a site with no source of its own follows: the setting behind Sign-in options.
  const every = s.settings.find((q) => q.ref.key === "sign_in_mode");
  const everyMode = every && settingValue(every);
  const modeName = useModeName([
    ...r.modes,
    ...(r.source === undefined ? [] : [r.source]),
    ...(everyMode === undefined ? [] : [String(everyMode)]),
  ]);
  // A site no cookie signs in has no source to pick and no way in.
  const takes = r.modes.length > 0;
  const state = !takes
    ? (r.hosts[0] ?? r.ref.site)
    : r.state === "signed_in"
      ? x.t(r.maybeVisit ? "signIns.maybeVisit" : "signIns.signedIn", {
          when: r.changed ? x.relative(r.changed) : "",
          source: modeName(r.source ?? "auto"),
        })
      : r.state === "expired"
        ? x.t("signIns.expired", { site })
        : x.t("signIns.notSignedIn");
  // What the site does apart from every site, said once, here.
  const own = [
    r.spec.mode === undefined
      ? undefined
      : r.spec.mode === "off"
        ? modeName("off")
        : x.t("signIns.ownSource", { source: modeName(r.spec.mode) }),
    r.spec.use === undefined ? undefined : x.t(`signIns.use.short.${r.spec.use}`),
  ].filter((t) => t !== undefined);
  return (
    <li ref={row} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm">
      <CircleUser
        className={cn(
          "size-5 shrink-0",
          r.state === "signed_in" && !r.maybeVisit
            ? "text-success"
            : r.state === "expired"
              ? "text-warning"
              : "text-muted-foreground",
        )}
        aria-hidden
      />
      <div className="min-w-0 flex-1 basis-40">
        <bdi className="font-medium">{site}</bdi>
        <p
          className={cn(
            "text-xs",
            r.state === "expired" ? "text-warning" : "text-muted-foreground",
          )}
        >
          {takes ? x.joined([state, ...own]) : <bdi dir="ltr">{state}</bdi>}
        </p>
        {r.clearing?.length ? (
          <p className="text-xs text-muted-foreground">
            {x.t("signIns.clearing", {
              site,
              sources: x
                .lists()
                .format(r.clearing.map((c) => x.t(`signIns.mode.${c}`, { defaultValue: c }))),
            })}
          </p>
        ) : null}
      </div>
      <SiteProfile site={r.ref.site} />
      {takes ? null : <span className="size-7 shrink-0" aria-hidden />}
      {takes ? (
        <Popover open={open} onOpenChange={setOpen}>
          <Hinted
            hint={x.t("signIns.optionsFor", { site })}
            render={
              <PopoverTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    data-options
                    aria-label={x.t("signIns.optionsFor", { site })}
                  />
                }
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </Hinted>
          <PopoverContent
            align="end"
            aria-label={x.t("signIns.optionsFor", { site })}
            className="w-[min(22rem,calc(100vw-2rem))] gap-3 p-3"
          >
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{x.t("signIns.siteSource")}</span>
              <ModePicker
                value={r.spec.mode ?? ""}
                modes={r.modes}
                inherit={everyMode === undefined ? "…" : modeName(String(everyMode))}
                label={x.t("signIns.modeFor", { site })}
                onChange={(v) =>
                  void edit([
                    {
                      ref: r.ref,
                      patch: { mode: v === "" ? null : v },
                      revision: r.revision,
                    } as never,
                  ])
                }
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{x.t("signIns.useTitle")}</span>
              <UsePicker r={r} site={site} />
            </div>
            {isFromExtension(r) ? (
              <p className="text-xs text-muted-foreground">{x.t("signIns.fromExtension")}</p>
            ) : null}
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <SignInActions r={r} site={site} size="sm" after={() => setOpen(false)} />
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
      {r.notices.map((n) => (
        <NoticeLine key={n.id} n={n} run={runNotice} className="basis-full ps-8">
          {/* What the source said, such as why the browser couldn't be read. */}
          {typeof n.params?.["reason"] === "string" ? (
            <bdi className="text-xs text-muted-foreground">{n.params["reason"]}</bdi>
          ) : null}
        </NoticeLine>
      ))}
    </li>
  );
}

const uses = SignInUse.strict.literals;
const useValue = (k: string | undefined) => (uses as ReadonlyArray<string>).find((u) => u === k);

/** What every site does now: the `sign_in_use` setting. */
const useEverySite = (s: ReturnType<typeof useStore>) => {
  const every = s.settings.find((q) => q.ref.key === "sign_in_use");
  return useValue(every && String(settingValue(every))) ?? "needed";
};

/** One site's pick of when its downloads use the sign-in, "Default (…)" first, its box the value alone. */
function UsePicker({ r, site }: { r: SignIn; site: string }) {
  const s = useStore();
  const edit = useEdit();
  const x = useText();
  const every = useEverySite(s);
  const items = [
    { value: "", label: x.t(`signIns.use.${every}`) },
    ...uses.map((u) => ({ value: u, label: x.t(`signIns.use.${u}`) })),
  ];
  return (
    <Select
      value={r.spec.use ?? ""}
      onValueChange={(v) =>
        void edit([
          { ref: r.ref, patch: { use: v === "" ? null : v }, revision: r.revision } as never,
        ])
      }
      items={items}
    >
      <SelectTrigger
        size="sm"
        className="w-fit min-w-44"
        aria-label={x.t("signIns.use.for", { site })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={false}
        align="start"
        className="w-auto min-w-(--anchor-width)"
      >
        <SelectItem value="">{x.t("signIns.default", { value: items[0]!.label })}</SelectItem>
        <SelectSeparator />
        {uses.map((u) => (
          <SelectItem key={u} value={u}>
            {x.t(`signIns.use.${u}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * The setting for every site: one radio row for each value, with its line,
 * and the risk below; while Settings finds, hidden unless its title or the
 * risk holds the words.
 */
function UseRadios() {
  const s = useStore();
  const edit = useEdit();
  const x = useText();
  const r = s.settings.find((q) => q.ref.key === "sign_in_use");
  const value = useEverySite(s);
  const title = x.t("signIns.useTitle");
  const found = useFound(title, {
    hint: x.t("signIns.use.risk"),
    also: x.t("settings.also.sign_in_use"),
  });
  if (!r) return null;
  return (
    <div className="flex flex-col gap-3 px-4 py-3" data-found={title} {...found}>
      <p className="text-sm font-medium" id="sign-in-use">
        {x.t("signIns.useTitle")}
      </p>
      <RadioGroup
        aria-labelledby="sign-in-use"
        value={value}
        onValueChange={(v) =>
          void edit([{ ref: r.ref, patch: { value: v }, revision: r.revision } as never])
        }
      >
        {uses.map((u) => (
          <Label row key={u} className="items-start gap-3 text-sm">
            <RadioGroupItem value={u} className="mt-0.5" />
            <span className="flex flex-col">
              <span>{x.t(`signIns.use.${u}`)}</span>
              <span className="text-xs text-muted-foreground">{x.t(`signIns.use.${u}Line`)}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      <p className="text-xs text-muted-foreground">{x.t("signIns.use.risk")}</p>
    </div>
  );
}

// The pick's own key: the browser and profile it sets, as its action's params give them.
const pickKey = (p: { browser?: string | undefined; profile?: string | undefined } | undefined) =>
  `${p?.browser ?? ""}\0${p?.profile ?? ""}`;
const isPick = (code: string) => code === "use_browser" || code === "use_browser_profile";

/**
 * The browser setting's pick: one for each profile the core finds on its
 * computer, and one for a browser without profiles, each shown as the
 * browser and the profile's label. The current browser is written out only
 * where no pick is it, as a profile set by its folder.
 */
function BrowserPicker({
  value,
  actions,
  disabled,
}: {
  value: unknown;
  actions: ReadonlyArray<Action>;
  disabled: boolean;
}) {
  const x = useText();
  const act = useAct();
  // Until the core's first look at its browser profiles ends, no picks
  // don't mean none.
  const record = useStore().settings.find((r) => r.ref.key === "browser");
  const looking = record?.pending === true;
  const picks = actions.filter((a) => isPick(a.code));
  const b = value as { name?: string; profile?: string } | undefined;
  const text = (a: Action) => {
    const p = a.params as { browser?: string; label?: string };
    return x.joined([p.browser === undefined ? undefined : x.name.browser(p.browser), p.label]);
  };
  const current = b === undefined ? undefined : pickKey({ browser: b.name, profile: b.profile });
  const matched = picks.some((a) => pickKey(a.params as never) === current);
  const now = b
    ? x.joined([b.name === undefined ? undefined : x.name.browser(b.name), b.profile])
    : record?.unset === undefined
      ? undefined
      : // What the core says no browser means: none read.
        x.t(codeKey("value", `UnsetMeaning.${record.unset}`), { defaultValue: record.unset });
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      {matched ? null : (
        <bdi dir="ltr" className="text-muted-foreground">
          {now}
        </bdi>
      )}
      {picks.length === 0 ? (
        <span role="status" className="text-xs text-muted-foreground">
          {x.t(looking ? "signIns.browserLooking" : "signIns.browserNoPicks")}
        </span>
      ) : (
        <Select
          value={matched ? current : null}
          onValueChange={(v) => {
            const pick = picks.find((a) => pickKey(a.params as never) === v);
            if (pick) void act(pick);
          }}
          disabled={disabled}
          items={picks.map((a) => ({ value: pickKey(a.params as never), label: text(a) }))}
        >
          <SelectTrigger
            size="sm"
            className="w-fit min-w-44"
            aria-label={x.t("signIns.browserPick")}
          >
            <SelectValue placeholder={x.t("signIns.browserPickHint")} />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start" className="w-auto">
            {picks.map((a) => (
              <SelectItem key={pickKey(a.params as never)} value={pickKey(a.params as never)}>
                {text(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </span>
  );
}

/**
 * Sign-in options: where every site's sign-in comes from, when downloads
 * use it, and the sources themselves; on Sites, and in Settings' search.
 */
export function SignInOptions() {
  const x = useText();
  const s = useStore();
  // What every site may share, as the core lists it, so a mode a newer core
  // adds shows; a core that lists none offers the contract's.
  const listed = s.settings.find((q) => q.ref.key === "sign_in_mode")?.values;
  const modes: ReadonlyArray<string> = Array.isArray(listed)
    ? (listed as ReadonlyArray<string>)
    : GlobalSignInMode.strict.literals;
  return (
    <div className="flex flex-col gap-4">
      <Group title={x.t("signIns.everySite")}>
        <SettingRow
          k="sign_in_mode"
          label={x.t("signIns.everySiteSource")}
          control={(set, value, disabled) => (
            <ModePicker
              value={String(value ?? "")}
              modes={modes}
              label={x.t("code.setting.sign_in_mode")}
              disabled={disabled}
              onChange={set}
            />
          )}
        />
        <UseRadios />
      </Group>
      <Group title={x.t("signIns.sourcesList")}>
        <SettingRow
          k="cookies_file"
          hint={
            <>
              {x.t(codeKey("setting", "cookies_fileHint"))} <CookiesFileHelp />
            </>
          }
        />
        <SettingRow
          k="browser"
          controls={isPick}
          control={(_, value, disabled, actions) => (
            <BrowserPicker value={value} actions={actions} disabled={disabled} />
          )}
        />
      </Group>
    </div>
  );
}
