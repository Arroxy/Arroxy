// What the extension alone decides; the rest is set in Arroxy.

import { HatGlasses, RefreshCw, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { browser, isChromium } from "../browser.ts";
import type { Settings as Kept, SignedIn } from "../kinds.ts";
import { bytes, list, t } from "../words.ts";
import { askFor, askForFiles, IconButton, Notice } from "./bits.tsx";
import { standingWords } from "./standing.ts";
import { ask, useSettings, useTold } from "./store.ts";

const Row = ({
  name,
  hint,
  children,
  below,
}: {
  name: string;
  hint?: ReactNode;
  children?: ReactNode;
  below?: ReactNode;
}) => (
  <section className="border-b px-3 py-3 last:border-b-0">
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">{name}</h2>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
    {below}
  </section>
);
const Sites = ({
  of,
  label,
  drop,
  shut,
}: {
  of: ReadonlyArray<string>;
  label: (site: string) => string;
  drop: (site: string) => void;
  /** Those the browser has to be asked for again. */
  shut?: ReadonlyArray<string>;
}) =>
  of.length ? (
    <ul className="mt-2 space-y-1">
      {of.map((site) => (
        <li key={site} className="flex items-center gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{site}</span>
          {shut?.includes(site) ? (
            <Button
              size="xs"
              variant="outline"
              aria-label={t("settings.allowSite", { site })}
              onClick={() => void askFor({ where: "picked" }, site)}
            >
              {t("popup.allow")}
            </Button>
          ) : null}
          <button
            type="button"
            aria-label={label(site)}
            title={label(site)}
            className="grid size-6 place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40"
            onClick={() => drop(site)}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  ) : null;

/** The sites whose sign-in Arroxy may use from this browser, each with its way out. */
function SignIns({ host }: { host: string | undefined }) {
  const all = useTold("signIns") ?? [];
  const isUnread = useTold("signInsUnread") === true;
  const privately = useTold("privately") === true;
  const isTurnedAway = useTold("standing")?.is === "off";
  const words = ({ state, unsure }: SignedIn) =>
    state === "stopping" && isTurnedAway
      ? t("settings.signIn.stoppingOff")
      : state === "signed_out" || state === "unread" || state === "stopping"
        ? t(`settings.signIn.${state}`)
        : unsure
          ? t("settings.signIn.unsure")
          : undefined;
  const nameOf = (s: SignedIn) => s.domains[0] ?? s.site;
  const isInUse = all.some(
    ({ state, domains }) =>
      (state === undefined || state === "kept") &&
      domains.some((d) => host === d || host?.endsWith(`.${d}`)),
  );
  return (
    <Row
      name={t("settings.signIns")}
      hint={t(
        isUnread
          ? "settings.signInsUnread"
          : all.length
            ? "settings.signInsHint"
            : "settings.signInsNone",
      )}
      below={
        <>
          {all.length ? (
            <ul className="mt-2 space-y-1">
              {all.map((s) => (
                <li key={s.site} className="flex items-center gap-1 text-xs">
                  <span className="min-w-0 flex-1">
                    <bdi className="block break-words">{list(s.domains)}</bdi>
                    {words(s) ? (
                      <span className="block text-muted-foreground">{words(s)}</span>
                    ) : null}
                  </span>
                  {s.state === "stopping" ? null : (
                    <>
                      <IconButton
                        label={t("settings.signInAgain", { site: nameOf(s) })}
                        onClick={() => ask({ is: "signInAgain", site: s.site })}
                      >
                        <RefreshCw aria-hidden />
                      </IconButton>
                      <IconButton
                        label={t("settings.signInOff", { site: nameOf(s) })}
                        onClick={() => ask({ is: "signInOff", site: s.site })}
                      >
                        <X aria-hidden />
                      </IconButton>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {host && !privately && !isInUse ? (
            <Button
              className="mt-2"
              size="xs"
              variant="outline"
              onClick={() => ask({ is: "signIn", site: host })}
            >
              {t("settings.signInUse", { site: host })}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

/** What became of the browser's question after a no. */
const Denied = ({ text }: { text: string }) => (
  <p role="status" className="mt-2 text-xs font-medium">
    {text}
  </p>
);
const set = (settings: Partial<Kept>) => ask({ is: "set", settings });
/** The sizes to choose from, in bytes, and the one set where it is none of them. */
const sizes = (from: number) =>
  [...new Set([20e6, 50e6, 200e6, 1e9, from])].toSorted((a, b) => a - b);
function Files() {
  const { big } = useSettings();
  const lost = useTold("bigLost") !== undefined;
  const isDenied = useTold("denied") === "files";
  const on = big.on && !lost;
  return (
    <Row
      name={t("settings.files")}
      hint={t(on ? "settings.filesOn" : "settings.filesOff")}
      below={
        on ? (
          <>
            <label className="mt-2 flex items-center gap-2 text-xs">
              {t("settings.filesFrom")}
              <select
                className="h-7 rounded-md border bg-background px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
                value={big.from}
                onChange={(e) => set({ big: { ...big, from: Number(e.target.value) } })}
              >
                {sizes(big.from).map((n) => (
                  <option key={n} value={n}>
                    {bytes(n)}
                  </option>
                ))}
              </select>
            </label>
            {big.not.length ? (
              <p className="mt-2 text-xs text-muted-foreground">{t("settings.filesNot")}</p>
            ) : null}
            <Sites
              of={big.not}
              label={(site) => t("settings.filesAgain", { site })}
              drop={(site) => set({ big: { ...big, not: big.not.filter((x) => x !== site) } })}
            />
          </>
        ) : (
          <>
            <p className="mt-1 text-xs text-muted-foreground">{t("settings.filesAsks")}</p>
            {isDenied ? <Denied text={t("popup.filesDenied")} /> : null}
          </>
        )
      }
    >
      <Switch
        aria-label={t("settings.files")}
        checked={on}
        onCheckedChange={(yes) =>
          yes
            ? void askForFiles({ big: { ...big, on: true } })
            : set({ big: { ...big, on: false } })
        }
      />
    </Row>
  );
}
const HINTS = {
  all: "settings.everyHint",
  picked: "settings.pickedHint",
  off: "settings.offHint",
} as const;

export function Settings() {
  const s = useSettings();
  const host = useTold("host");
  const keys = useTold("keys");
  const allowed = useTold("allowed");
  const privately = useTold("privately") === true;
  const every = useTold("every") === true;
  const shut = useTold("shut") ?? [];
  const standing = useTold("standing");
  const isDenied = useTold("denied") === "button";
  const opens = (page: string) => void browser.tabs.create({ url: page });
  return (
    <div className="min-h-0 overflow-y-auto">
      {privately ? <Notice icon={<HatGlasses />} title={t("settings.privateHere")} /> : null}
      <Row name={t("settings.press")} hint={t("settings.pressHint")}>
        <Button size="sm" variant="outline" onClick={() => ask({ is: "show" })}>
          {t("way.show")}
        </Button>
      </Row>
      <Row
        name={t("settings.button")}
        hint={t(HINTS[s.where])}
        below={
          <>
            <ToggleGroup
              variant="outline"
              size="sm"
              className="mt-2"
              aria-label={t("settings.button")}
              value={[s.where]}
              onValueChange={(v: Array<string>) => {
                const where = v[0] as Kept["where"] | undefined;
                if (where === "all" && !every) void askFor({ where });
                // The sites picked before are still there, and the browser is asked for them again.
                else if (where === "picked" && shut.length && !privately)
                  void askFor({ where }, ...shut).then((yes) => yes || set({ where }));
                else if (where) set({ where });
              }}
            >
              {/* What the browser would have to be asked for outlasts a private window. */}
              <ToggleGroupItem value="all" disabled={privately && !every}>
                {t("settings.every")}
              </ToggleGroupItem>
              <ToggleGroupItem value="picked">{t("settings.picked")}</ToggleGroupItem>
              <ToggleGroupItem value="off">{t("settings.off")}</ToggleGroupItem>
            </ToggleGroup>
            {s.where === "off" ? null : (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span id="show-when">{t("settings.show")}</span>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  aria-labelledby="show-when"
                  value={[s.show]}
                  onValueChange={(v: Array<string>) =>
                    v[0] && set({ show: v[0] === "always" ? "always" : "point" })
                  }
                >
                  <ToggleGroupItem value="point">{t("settings.point")}</ToggleGroupItem>
                  <ToggleGroupItem value="always">{t("settings.always")}</ToggleGroupItem>
                </ToggleGroup>
              </div>
            )}
            {s.where === "picked" ? (
              <>
                <Sites
                  of={s.sites}
                  label={(site) => t("settings.takeOff", { site })}
                  drop={(site) => set({ sites: s.sites.filter((x) => x !== site) })}
                  shut={privately ? [] : shut}
                />
                {host && !s.sites.includes(host) ? (
                  <Button
                    className="mt-2"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      const settings = { where: "picked" as const, sites: [...s.sites, host] };
                      if (privately) set(settings);
                      else void askFor(settings, host);
                    }}
                  >
                    {t("settings.turnOn", { site: host })}
                  </Button>
                ) : null}
              </>
            ) : null}
            {s.where !== "off" && s.hidden.length ? (
              <>
                <p className="mt-2 text-xs text-muted-foreground">{t("settings.hidden")}</p>
                <Sites
                  of={s.hidden}
                  label={(site) => t("settings.unhide", { site })}
                  drop={(site) => set({ hidden: s.hidden.filter((x) => x !== site) })}
                />
              </>
            ) : null}
            {isDenied ? <Denied text={t("first.denied")} /> : null}
            <p className="mt-2 text-xs text-muted-foreground">{t("first.tells")}</p>
          </>
        }
      />
      <SignIns host={host} />
      {privately ? null : <Files />}
      <Row
        name={t("settings.private")}
        hint={
          <>
            {t(allowed ? "settings.privateOn" : "settings.privateOff")}
            {/* Firefox lets no extension open that page of its own. */}
            {isChromium() ? null : ` ${t("settings.where")}`}
          </>
        }
      >
        {isChromium() ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => opens(`chrome://extensions/?id=${browser.runtime.id}`)}
          >
            {t(allowed ? "settings.change" : "settings.allow")}
          </Button>
        ) : null}
      </Row>
      <Row
        name={t("settings.shortcut")}
        hint={keys ? t("settings.shortcutHint", { keys }) : t("settings.shortcutNone")}
      >
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            browser.commands.openShortcutSettings
              ? void browser.commands.openShortcutSettings()
              : opens("chrome://extensions/shortcuts")
          }
        >
          {t("settings.change")}
        </Button>
      </Row>
      <Row
        name={
          standing?.is === "ready"
            ? t("settings.connected")
            : (standingWords(standing)?.title ?? t("choose.waiting"))
        }
        hint={t("settings.apart")}
      />
    </div>
  );
}
