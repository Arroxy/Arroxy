// Sites: what Arroxy keeps for each site, a row per site with a sign-in or
// a profile (`SiteProfiles.tsx`), the two apart. A sign-in as the core
// keeps it (never its values), where its cookies come from, and its actions. Signing in is a person's
// action: the desktop app opens Explore at the page the core names. Where
// sign-ins come from for every site is a core setting.
import { useEffect, useRef, useState } from "react";
import { CircleUser, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { NoticeLine } from "@/components/notice";
import { SettingRow, settingValue } from "@/screens/settings/SettingsScreen";
import { useAct, useActionText } from "@/view/action";
import { reportNotices } from "@/view/report";
import { useGo } from "@/view/nav";
import { ExploreData } from "./ExploreData";
import { SiteOnlyRow, SiteProfileActions, SiteProfilePicker } from "./SiteProfiles";

/** A sign-in source in words: the window's, else the core's own English for one a newer core adds. */
function useModeName(modes: ReadonlyArray<string> = []) {
  const x = useText();
  // The core's words are asked for only when a source has none of the window's.
  const served = useEnumMessages(modes.some((m) => !x.has(`signIns.mode.${m}`)));
  return (m: string) =>
    x.t(`signIns.mode.${m}`, { defaultValue: served?.get("SignInMode")?.get(m) ?? m });
}

/**
 * Where a sign-in comes from: `inherit` (a site's "Same as every site: …",
 * the empty value) first, then the sources, then Never, each group after a
 * separator, in a list below the box as wide as its longest item. Picking
 * `inherit` hands `onChange` the empty value, which the caller sends as unset. Which
 * modes there are is the core's: a site's record lists them, and the
 * `sign_in_mode` setting's record those every site may share.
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
      <SelectTrigger
        size="sm"
        className={inherit === undefined ? "w-fit min-w-44" : "w-80"}
        aria-label={label}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={false}
        align="start"
        className="w-auto min-w-(--anchor-width)"
      >
        {inherit === undefined ? null : (
          <>
            <SelectItem value="">{inherit}</SelectItem>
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

export function SignInsScreen() {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const [sources, setSources] = useState(false);
  return (
    <Page
      title={x.t("signIns.title")}
      actions={
        <Button size="sm" variant="outline" onClick={() => setSources(true)}>
          {x.t("signIns.sources")}
        </Button>
      }
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
        <p className="text-sm text-muted-foreground">{x.t("sites.intro")}</p>
        <p className="text-sm text-muted-foreground">{x.t("signIns.intro")}</p>
        {s.signIns.length || s.sites.length ? (
          <ul className="divide-y rounded-lg border">
            {s.signIns.map((r) => (
              <SignInRow key={r.ref.site} r={r} />
            ))}
            {s.sites
              .filter((q) => !s.signIns.some((r) => r.ref.site === q.ref.site))
              .map((q) => (
                <SiteOnlyRow key={q.ref.site} r={q} />
              ))}
          </ul>
        ) : (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            {x.t("signIns.none")}
          </p>
        )}
        <SiteProfileActions />
        <p className="text-xs text-muted-foreground">{x.t("sites.footnote")}</p>
        {s.explore ? (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              // Whatever site Explore was opened for before is done with.
              void s.explore?.do({ _tag: "endSignIn" });
              go("explore");
            }}
          >
            <Plus aria-hidden />
            {x.t("signIns.another")}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{x.t("signIns.desktopOnly")}</p>
        )}
        <ExploreData />
      </div>
      <Dialog open={sources} onOpenChange={setSources}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{x.t("signIns.sourcesTitle")}</DialogTitle>
            <DialogDescription>{x.t("signIns.sourcesHint")}</DialogDescription>
          </DialogHeader>
          <Sources />
          <DialogFooter>
            <Button onClick={() => setSources(false)}>{x.t("common.done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function SignInRow({ r }: { r: SignIn }) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const site = x.name.site(r.ref.site);
  const row = useRef<HTMLLIElement>(null);
  // What a sign-out's report says beyond the row's own change. The row's
  // other actions happen at the site and send no call.
  const sayAfterSignOut = (report: WriteReport | undefined) => {
    const lines = reportNotices(report);
    if (lines.length)
      s.toast({
        key: "signIns.signedOut",
        values: { site },
        lines: lines.map((n) => ({ ...n, kind: "notice" as const })),
      });
  };
  // A notice's action, such as Dismiss, takes its button away once the
  // record changes: focus stays in the row, on its source.
  const fromNotice = useRef(false);
  const runNotice = (a: Action, fills?: ReadonlyArray<Fill>) => {
    fromNotice.current = true;
    return act(a, fills);
  };
  useEffect(() => {
    const el = row.current;
    // Only once the button took focus with it, never from where the user went.
    if (!fromNotice.current || !el || document.activeElement !== document.body) return;
    fromNotice.current = false;
    el.querySelector<HTMLElement>("[role=combobox]")?.focus();
  }, [r.notices]);
  const mode = r.spec.mode;
  // What "Same as every site" stands for now: the setting behind "Where sign-ins come from…".
  const every = s.settings.find((q) => q.ref.key === "sign_in_mode");
  const everyMode = every && settingValue(every);
  const modeName = useModeName([
    ...r.modes,
    ...(r.source === undefined ? [] : [r.source]),
    ...(everyMode === undefined ? [] : [String(everyMode)]),
  ]);
  const inherit = x.t("signIns.likeEverySite", {
    mode: everyMode === undefined ? "…" : modeName(String(everyMode)),
  });
  return (
    <li ref={row} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm">
      <CircleUser
        className={cn(
          "size-5 shrink-0",
          r.state === "signed_in"
            ? "text-success"
            : r.state === "expired"
              ? "text-warning"
              : "text-muted-foreground",
        )}
        aria-hidden
      />
      <div className="min-w-0 flex-1 basis-48">
        <bdi className="font-medium">{site}</bdi>
        <p
          className={cn(
            "text-xs",
            r.state === "expired" ? "text-warning" : "text-muted-foreground",
          )}
        >
          {r.state === "signed_in"
            ? x.t("signIns.signedIn", {
                when: r.changed ? x.relative(r.changed) : "",
                source: modeName(r.source ?? "auto"),
              })
            : r.state === "expired"
              ? x.t("signIns.expired", { site })
              : x.t("signIns.notSignedIn")}
        </p>
        {r.clearing?.length ? (
          <p className="text-xs text-muted-foreground">
            {x.t("signIns.clearing", {
              site,
              sources: new Intl.ListFormat(x.lang).format(
                r.clearing.map((c) => x.t(`signIns.mode.${c}`, { defaultValue: c })),
              ),
            })}
          </p>
        ) : null}
      </div>
      <ModePicker
        value={mode ?? ""}
        modes={r.modes}
        inherit={inherit}
        label={x.t("signIns.modeFor", { site })}
        onChange={(v) =>
          void s.edit([
            { ref: r.ref, patch: { mode: v === "" ? null : v }, revision: r.revision } as never,
          ])
        }
      />
      <UsePicker r={r} site={site} />
      <SiteProfilePicker site={r.ref.site} label={x.t("sites.profileFor", { site })} />
      <span className="ms-auto flex min-w-64 justify-end gap-1">
        {r.actions.map((a) => (
          <Button
            key={a.code}
            size="xs"
            variant={a.code === "sign_in" ? "default" : "ghost"}
            onClick={() =>
              void act(a).then((report) => a.code === "remove" && sayAfterSignOut(report))
            }
          >
            {x.t(`signIns.action.${a.code}`, { defaultValue: label(a) })}
          </Button>
        ))}
      </span>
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

/** One site's pick of when its downloads use the sign-in, "Same as every site" first. */
function UsePicker({ r, site }: { r: SignIn; site: string }) {
  const s = useStore();
  const x = useText();
  const every = useEverySite(s);
  const items = [
    {
      value: "",
      label: x.t("signIns.use.likeEverySite", { use: x.t(`signIns.use.short.${every}`) }),
    },
    ...uses.map((u) => ({ value: u, label: x.t(`signIns.use.${u}`) })),
  ];
  return (
    <Select
      value={r.spec.use ?? ""}
      onValueChange={(v) =>
        void s.edit([
          { ref: r.ref, patch: { use: v === "" ? null : v }, revision: r.revision } as never,
        ])
      }
      items={items}
    >
      <SelectTrigger size="sm" className="w-80" aria-label={x.t("signIns.use.for", { site })}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={false}
        align="start"
        className="w-auto min-w-(--anchor-width)"
      >
        <SelectItem value="">{items[0]!.label}</SelectItem>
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

/** The setting for every site: one radio row for each value, with its line, and the risk below. */
function UseRadios() {
  const s = useStore();
  const x = useText();
  const r = s.settings.find((q) => q.ref.key === "sign_in_use");
  const value = useEverySite(s);
  if (!r) return null;
  return (
    <div className="flex flex-col gap-3 py-2">
      <p className="text-sm font-medium" id="sign-in-use">
        {x.t("signIns.useTitle")}
      </p>
      <RadioGroup
        aria-labelledby="sign-in-use"
        value={value}
        onValueChange={(v) =>
          void s.edit([{ ref: r.ref, patch: { value: v }, revision: r.revision } as never])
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
    return [p.browser === undefined ? undefined : x.name.browser(p.browser), p.label]
      .filter(Boolean)
      .join(" · ");
  };
  const current = b === undefined ? undefined : pickKey({ browser: b.name, profile: b.profile });
  const matched = picks.some((a) => pickKey(a.params as never) === current);
  const now = b
    ? [b.name === undefined ? undefined : x.name.browser(b.name), b.profile]
        .filter(Boolean)
        .join(" · ")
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

// Where every site's sign-in comes from, and the sources themselves.
function Sources() {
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
        <SettingRow k="cookies_file" />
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
