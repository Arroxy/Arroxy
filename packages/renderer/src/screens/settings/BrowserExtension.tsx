// Settings' page Browser extension: each browser on this computer with the
// button that opens its store's page, why one can't have the extension, what
// must come first where none can reach Arroxy, and the switch that lets them.
// Which browsers, and what each can have, is the core's to say
// (`ExtensionHere`, packages/contract/src/records.ts).
import { type ReactNode, useEffect, useState } from "react";
import { Check, ChevronRight, ExternalLink, Hand, Info } from "lucide-react";
import { codeKey } from "@arroxy/client/text";
import { BrowserLogo } from "@/components/browser-logo";
import { CopyButton } from "@/components/copy-button";
import { useSearching } from "@/components/find";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useText } from "@/i18n";
import { ComingHere } from "@/screens/coming/ComingHere";
import { type Setting, type Shell, useStore } from "@/store";
import type { PlacedId } from "@/view/coming";
import { useEdit } from "@/view/edit";
import { type ExtensionHere, isFromExtension, useExtensionSetting } from "@/view/extension";
import { SettingRow, settingValue } from "./SettingsScreen";

type Here = ExtensionHere["browsers"][number];
type Name = Here["browser"];

// The browsers most people have, which stand first; the rest keep the core's order.
const usual: ReadonlyArray<Name> = ["firefox", "chrome", "edge", "brave"];
const placeOf = (b: Here) => {
  const at = usual.indexOf(b.browser);
  return at < 0 ? usual.length : at;
};

// Those still without the extension, and the feature a vote for it names.
const coming: { readonly [N in Name]?: PlacedId } = {
  edge: "extensionInEdge",
  opera: "extensionInOpera",
};
/** What to vote for to have it in this browser; none where it can have it, or no store could help. */
const votedFor = (b: Here) => (can(b) || b.reach === "sandboxed" ? undefined : coming[b.browser]);

/** A press of a browser's button; `elsewhere`: its page went to the default browser. */
type Pressed = { readonly key: string; readonly elsewhere?: boolean };

const keyOf = (b: Here) => `${b.browser} ${b.sandbox ?? ""}`;
/** Whether it can be given the extension, now or once its folder is shared. */
const can = (b: Here) => b.page !== undefined;
/** Those that can first. */
const sorted = (all: ReadonlyArray<Here>) =>
  all.toSorted((a, b) => Number(can(b)) - Number(can(a)) || placeOf(a) - placeOf(b));

const useWords = () => {
  const x = useText();
  const value = (of: string, v: string) => x.t(codeKey("value", `${of}.${v}`), { defaultValue: v });
  const browser = (b: Name) => value("ExtensionBrowser", b);
  return {
    x,
    value,
    browser,
    /** The browser, with the sandbox it came in, which tells two of one apart. */
    named: (b: Here) =>
      b.sandbox === undefined
        ? browser(b.browser)
        : x.t("settings.extension.named", {
            browser: browser(b.browser),
            sandbox: value("BrowserSandbox", b.sandbox),
          }),
    /** What the system or the browser may ask on the way, a sentence each. */
    asks: (b: Here) => [
      ...(b.reach === "asks" ? [x.t("settings.extension.asks")] : []),
      ...(b.otherStore
        ? [x.t("settings.extension.otherStore", { browser: browser(b.browser) })]
        : []),
    ],
    /** Why it can't be given the extension. */
    whyNot: (b: Here) =>
      b.reach === "sandboxed"
        ? x.t("settings.extension.sandboxed", {
            sandbox: b.sandbox === undefined ? "" : value("BrowserSandbox", b.sandbox),
          })
        : b.reach === "coming" || votedFor(b) !== undefined
          ? x.t("settings.extension.coming")
          : x.t("settings.extension.noPage", { browser: browser(b.browser) }),
  };
};

/**
 * The setting's record as it stands while this page shows: read again as the
 * page opens and as the person comes back to the window, since a browser
 * installed meanwhile changes no record.
 */
const useReadAgain = (r: Setting | undefined): Setting | undefined => {
  const { getSetting } = useStore();
  // `of`: the store's record it was read after, which a newer one replaces,
  // such as once a store has the extension, whose revision is the same.
  const [read, setRead] = useState<{ readonly of: Setting; readonly now: Setting }>();
  useEffect(() => {
    if (r === undefined) return;
    let shown = true;
    const again = () =>
      void getSetting(r.ref.key).then(
        (now) => shown && setRead({ of: r, now }),
        () => {},
      );
    again();
    window.addEventListener("focus", again);
    return () => {
      shown = false;
      window.removeEventListener("focus", again);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the store's verbs are new at each draw
  }, [r]);
  return read !== undefined && read.of === r ? read.now : r;
};

export function BrowserExtension() {
  const x = useText();
  const { shell, queue, signIns } = useStore();
  const r = useReadAgain(useExtensionSetting());
  const searching = useSearching();
  // The browser whose button was pressed last, and where its page went.
  const [pressed, setPressed] = useState<Pressed>();
  const here = r?.extension;
  if (r === undefined || here === undefined) return null;
  if (shell === undefined)
    return <p className="text-sm text-muted-foreground">{x.t("settings.extension.desktopOnly")}</p>;
  const first = <First r={r} />;
  // No app beside this core, so nothing on this page would do anything.
  if (r.unsupported === "browsers_no_app") return first;
  const on = settingValue(r) === true && r.unsupported === undefined;
  const shares = here.limit === "from_flatpak";
  const add = (b: Here) => <AddButton b={b} shell={shell} onOpen={setPressed} key={keyOf(b)} />;
  return (
    <>
      {searching ? null : first}
      <div className="flex flex-col gap-3">
        <Group title={x.t("settings.extension.add")} hint={x.t("settings.extension.what")}>
          {here.browsers.length === 0 ? (
            <Row
              label={x.t("settings.extension.none")}
              hint={x.t("settings.extension.noneHint")}
              also={x.t("settings.also.extension")}
            />
          ) : shares ? (
            <Share all={sorted(here.browsers)} on={on} add={add} pressed={pressed} shell={shell} />
          ) : (
            sorted(here.browsers).map((b) => (
              <BrowserRow key={keyOf(b)} b={b} on={on} pressed={pressed} shell={shell}>
                {can(b) ? on ? add(b) : null : <Vote b={b} />}
              </BrowserRow>
            ))
          )}
        </Group>
        {searching ? null : (
          <>
            {here.limit === "while_open" ? (
              <p className="px-1 text-xs text-muted-foreground">
                {x.t(codeKey("value", "ExtensionLimit.while_open"))}
              </p>
            ) : null}
            {queue.usedFeatures?.includes("extension") ? (
              <p className="flex items-start gap-1.5 px-1 text-xs text-muted-foreground">
                <Check className="size-4 shrink-0" aria-hidden />
                {x.t("settings.extension.used")}
              </p>
            ) : null}
            <Help
              shares={shares}
              sandboxes={shares || here.browsers.some((b) => b.sandbox !== undefined)}
            />
          </>
        )}
      </div>
      <Group title={x.t("settings.extension.access")}>
        <SettingRow
          k="browser_extension"
          said={!searching}
          hint={
            <>
              {x.t("code.setting.browser_extensionHint")}
              {signIns.some(isFromExtension) ? (
                <span className="mt-0.5 block">{x.t("settings.extension.signInsStay")}</span>
              ) : null}
            </>
          }
        />
      </Group>
    </>
  );
}

/** What comes before any browser: why none can reach Arroxy now. */
function First({ r }: { r: Setting }) {
  const { x, value } = useWords();
  const edit = useEdit();
  const [saving, setSaving] = useState(false);
  const note = (icon: ReactNode, words: string, action?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-sm [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <p className="min-w-0 flex-1 basis-48">{words}</p>
      {action}
    </div>
  );
  if (r.unsupported !== undefined)
    return note(
      // One the person can act on, by moving the app, has the mark of what waits for them.
      r.unsupported === "browsers_not_moved" ? (
        <Hand className="text-warning" aria-hidden />
      ) : (
        <Info className="text-muted-foreground" aria-hidden />
      ),
      value("SettingUnsupported", r.unsupported),
    );
  if (settingValue(r) === true) return null;
  const name = x.t("code.setting.browser_extension", { defaultValue: r.message });
  return note(
    <Info className="text-muted-foreground" aria-hidden />,
    x.t("settings.extension.off", { setting: name }),
    r.managedBy === undefined ? (
      <Button
        size="sm"
        disabled={saving}
        onClick={() => {
          setSaving(true);
          void edit([{ ref: r.ref, patch: { value: true } } as never]).finally(() =>
            setSaving(false),
          );
        }}
      >
        {x.t("settings.extension.turnOn")}
      </Button>
    ) : undefined,
  );
}

/** Whether the app itself can open this browser at the page; undefined until it says. */
const useOpensItself = (shell: Shell, b: Here): boolean | undefined => {
  const [opens, setOpens] = useState<boolean>();
  const { browser, sandbox } = b;
  useEffect(() => {
    let shown = true;
    shell.storePage.opensItself(browser, sandbox).then(
      (o) => shown && setOpens(o),
      () => shown && setOpens(false),
    );
    return () => void (shown = false);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the shell is one for the window's life
  }, [browser, sandbox]);
  return opens;
};

/** Its button as it will be, locked, which takes the person's vote for it. */
function Vote({ b }: { b: Here }) {
  const { x, named } = useWords();
  const id = votedFor(b);
  if (id === undefined) return null;
  return (
    <ComingHere id={id}>
      <Button size="sm" variant="outline">
        {x.t("settings.extension.addTo", { browser: named(b) })}
      </Button>
    </ComingHere>
  );
}

function AddButton({
  b,
  shell,
  onOpen,
}: {
  b: Here;
  shell: Shell;
  onOpen: (p: Pressed | undefined) => void;
}) {
  const { x, named } = useWords();
  const s = useStore();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        const key = keyOf(b);
        onOpen({ key });
        shell.storePage.open(b.browser, b.sandbox).then(
          (where) => onOpen({ key, elsewhere: where === "default" }),
          (e: unknown) => {
            onOpen(undefined);
            s.toast({ key: "settings.extension.notOpened", values: { reason: x.failure(e) } });
          },
        );
      }}
    >
      {x.t("settings.extension.addTo", { browser: named(b) })}
      <ExternalLink data-icon="inline-end" aria-hidden />
    </Button>
  );
}

/**
 * Where its button's page opens, with the link for who wants to open it by
 * hand: at once where the app can't pick the browser, else once it was pressed.
 * `itself`: see `useOpensItself`.
 */
function Opens({
  b,
  itself,
  pressed,
}: {
  b: Here;
  itself: boolean | undefined;
  pressed: Pressed | undefined;
}) {
  const { x, browser } = useWords();
  const opened = pressed?.key === keyOf(b) ? pressed : undefined;
  if (itself === undefined || (itself && !opened)) return null;
  const says = !opened ? "inDefault" : (opened.elsewhere ?? !itself) ? "openingDefault" : "opening";
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span role="status">
        {x.t(`settings.extension.${says}`, { browser: browser(b.browser) })}
      </span>
      <CopyButton size="xs" text={b.page ?? ""} shown={x.t("settings.extension.copyLink")} />
    </span>
  );
}

/** The browsers here that can be given the extension now and would find Arroxy, each once; none where no browser can. */
export const useBrowsersToAdd = (): ReadonlyArray<Name> => {
  const here = useReadAgain(useExtensionSetting())?.extension;
  return here?.canAdd === true
    ? [
        ...new Set(
          sorted(here.browsers)
            .filter((b) => can(b) && b.reach !== "unshared")
            .map((b) => b.browser),
        ),
      ]
    : [];
};

function BrowserRow({
  b,
  on,
  pressed,
  shell,
  children,
}: {
  b: Here;
  on: boolean;
  pressed: Pressed | undefined;
  shell: Shell;
  children: ReactNode;
}) {
  const { x, named, asks, whyNot } = useWords();
  const itself = useOpensItself(shell, b);
  const hint = can(b) ? (
    on && (pressed?.key === keyOf(b) || itself === false) ? (
      <Opens b={b} itself={itself} pressed={pressed} />
    ) : undefined
  ) : (
    whyNot(b)
  );
  const first = on ? asks(b) : [];
  return (
    <Row
      label={named(b)}
      muted={!can(b)}
      icon={<BrowserLogo browser={b.browser} className="size-4" />}
      hint={
        first.length === 0 ? (
          hint
        ) : (
          <span className="flex flex-col gap-1">
            {first.map((says) => (
              <span key={says}>{says}</span>
            ))}
            {hint}
          </span>
        )
      }
      also={x.t("settings.also.extension")}
    >
      {children}
    </Row>
  );
}

const block =
  "mt-1.5 block rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]";

/** Something to copy into another program, under what to do with it. */
function ToCopy({ says, text }: { says: string; text: string }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span>{says}</span>
        <CopyButton size="xs" text={text} label={says} />
      </div>
      <code dir="ltr" className={block}>
        {text}
      </code>
    </div>
  );
}

/**
 * In Arroxy's Flatpak, which sees no browser and lets none in: the person names
 * theirs, learns what sharing its folder gives away, shares it, and adds the
 * extension.
 */
function Share({
  all,
  on,
  add,
  pressed,
  shell,
}: {
  all: ReadonlyArray<Here>;
  on: boolean;
  add: (b: Here) => ReactNode;
  pressed: Pressed | undefined;
  shell: Shell;
}) {
  const { x, browser, asks, whyNot } = useWords();
  const [picked, setPicked] = useState<Name>();
  // One whose folder is shared already is theirs.
  const b =
    all.find((h) => h.browser === picked) ??
    all.find((h) => can(h) && h.share === undefined) ??
    all[0]!;
  const itself = useOpensItself(shell, b);
  const name = browser(b.browser);
  const last = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span>{x.t("settings.extension.share.add")}</span>
        {on ? add(b) : null}
      </div>
      <div className="mt-1.5 text-xs text-muted-foreground">
        {on
          ? asks(b).map((says) => (
              <p key={says} className="mb-1">
                {says}
              </p>
            ))
          : null}
        {on ? <Opens b={b} itself={itself} pressed={pressed} /> : null}
      </div>
    </>
  );
  const label = x.t("settings.extension.share.yours");
  return (
    <Row
      label={label}
      hint={x.t("settings.extension.share.why")}
      also={x.t("settings.also.extension")}
    >
      <Select<Name> value={b.browser} onValueChange={(v) => setPicked(v ?? undefined)}>
        <SelectTrigger size="sm" aria-label={label} className="min-w-40">
          <SelectValue>{name}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {all.map((h) => (
            <SelectItem key={keyOf(h)} value={h.browser}>
              {browser(h.browser)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex basis-full flex-col gap-3 pt-2 text-sm">
        {!can(b) ? (
          <p>{whyNot(b)}</p>
        ) : b.share === undefined ? (
          <div>
            <p>{x.t("settings.extension.share.shared", { browser: name })}</p>
            <div className="mt-2">{last}</div>
          </div>
        ) : (
          <>
            <p className="flex gap-2">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>{x.t("settings.extension.share.means", { browser: name })}</span>
            </p>
            <ol className="flex list-decimal flex-col gap-3 ps-5">
              <li>
                <ToCopy
                  says={x.t("settings.extension.share.flatseal")}
                  text={b.share.files.join("\n")}
                />
                <div className="mt-2">
                  <ToCopy says={x.t("settings.extension.share.command")} text={b.share.command} />
                </div>
              </li>
              <li>{x.t("settings.extension.share.restart")}</li>
              <li>{last}</li>
            </ol>
          </>
        )}
        <p className="text-xs text-muted-foreground">{x.t("settings.extension.share.sandboxed")}</p>
      </div>
    </Row>
  );
}

/** What to try when the extension finds no Arroxy: a browser never says why. */
function Help({ shares, sandboxes }: { shares: boolean; sandboxes: boolean }) {
  const x = useText();
  const steps = [
    "open",
    "on",
    "update",
    ...(shares ? ["shared"] : []),
    ...(sandboxes ? ["sandboxed"] : []),
    "managed",
  ];
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-md px-1 text-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-panel-open:rotate-90 rtl:-scale-x-100 rtl:group-data-panel-open:-rotate-90"
        />
        {x.t("settings.extension.help.title")}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm">
          <p className="text-xs text-muted-foreground">{x.t("settings.extension.help.why")}</p>
          <ol className="flex list-decimal flex-col gap-1 ps-5">
            {steps.map((step) => (
              <li key={step}>
                {x.t(`settings.extension.help.${step}`, {
                  setting: x.t("code.setting.browser_extension", { defaultValue: "" }),
                })}
              </li>
            ))}
          </ol>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
