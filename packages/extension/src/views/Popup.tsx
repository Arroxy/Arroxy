// The toolbar's window: what the page has, what of it is on its way, and the
// extension's settings.

import {
  ArrowDownToLine,
  ArrowLeft,
  ExternalLink,
  EyeOff,
  FileDown,
  HatGlasses,
  ListVideo,
  LockKeyhole,
  Power,
  Settings as Gear,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isIn, questionsLeft, siteOf, standsAt } from "../background/settings.ts";
import { browser } from "../browser.ts";
import { LISTED, mainOf, type Box, type Mark, type PageLook, type Thing } from "../kinds.ts";
import { profileName, shortOf, t } from "../words.ts";
import { askFor, askForFiles, IconButton, Notice, Pic } from "./bits.tsx";
import { NoteBox } from "./Card.tsx";
import { Choices } from "./Choices.tsx";
import { DownloadRow } from "./rows.tsx";
import { calmAsShown } from "./calm.ts";
import { Settings } from "./Settings.tsx";
import { SITE, standingWords } from "./standing.ts";
import { ask, useSettings, useTold } from "./store.ts";

type View =
  | { readonly is: "main" }
  | { readonly is: "settings" }
  | { readonly is: "choices"; readonly of: Thing };

export function Popup() {
  // What it shows comes a moment after the window itself.
  const isFilled = useTold("settings") !== undefined;
  useEffect(calmAsShown, [isFilled]);
  const [view, turn] = useState<View>({ is: "main" });
  const note = useTold("note");
  const back = () => {
    if (view.is === "choices") ask({ is: "choices" });
    turn({ is: "main" });
  };
  return (
    <main className="flex max-h-[600px] min-h-40 flex-col bg-popover font-sans text-sm text-popover-foreground">
      {view.is === "main" ? (
        <Main
          settings={() => turn({ is: "settings" })}
          choose={(of) => {
            ask({ is: "choices", thing: of });
            turn({ is: "choices", of });
          }}
        />
      ) : (
        <>
          <header className="flex shrink-0 items-center gap-1 border-b p-1.5">
            <IconButton label={t("popup.back")} onClick={back}>
              <ArrowLeft className="rtl:rotate-180" />
            </IconButton>
            <h1 className="truncate font-semibold">
              {view.is === "settings" ? t("popup.settings") : <bdi>{view.of.title}</bdi>}
            </h1>
          </header>
          {view.is === "settings" ? (
            <Settings />
          ) : (
            <Choices
              thing={view.of}
              go={(take) => {
                ask({ is: "take", things: [view.of], ...take });
                back();
              }}
            />
          )}
        </>
      )}
      {note ? (
        <div className="shrink-0 border-t p-2">
          <NoteBox note={note} />
        </div>
      ) : null}
    </main>
  );
}

interface Goes {
  readonly settings: () => void;
  readonly choose: (t: Thing) => void;
}
function Main({ settings, choose }: Goes) {
  const standing = useTold("standing");
  const privately = useTold("privately");
  const missing = standing?.is === "missing";
  return (
    <>
      <header className="flex shrink-0 items-center gap-2 border-b py-1.5 ps-3 pe-1.5">
        <AppMark className="size-5" />
        <h1 className="flex-1 font-semibold">Arroxy</h1>
        {missing ? null : (
          <IconButton label={t("way.show")} onClick={() => ask({ is: "show" })}>
            <ExternalLink />
          </IconButton>
        )}
        <IconButton label={t("popup.settings")} onClick={settings}>
          <Gear />
        </IconButton>
      </header>
      {missing ? (
        <Missing />
      ) : (
        <div className="min-h-0 overflow-y-auto pb-2">
          <App />
          <Left />
          {privately ? (
            <Notice
              icon={<HatGlasses />}
              title={t("popup.private")}
              text={t("popup.privateText")}
            />
          ) : null}
          <Page choose={choose} />
          <FilesHere />
          <Downloads />
        </div>
      )}
    </>
  );
}
/** With no Arroxy there nothing here does anything, so this is all there is. */
function Missing() {
  const knew = useSettings().answered.length > 0;
  const site = SITE;
  return (
    <div className="space-y-3 p-4">
      <div>
        <p className="font-semibold">{t(knew ? "popup.gone" : "popup.missing")}</p>
        <p className="text-muted-foreground">
          {knew ? t("popup.goneText") : standingWords({ is: "missing" })?.text}
        </p>
      </div>
      {site === undefined ? null : (
        <Button onClick={() => void browser.tabs.create({ url: site })}>{t("popup.get")}</Button>
      )}
    </div>
  );
}
/** How Arroxy stands, where that isn't simply open. */
function App() {
  const said = standingWords(useTold("standing"));
  if (!said) return null;
  return (
    <Notice
      icon={<Power />}
      title={said.title}
      {...(said.text === undefined ? {} : { text: said.text })}
      {...(said.wrong ? { tone: "warning" } : {})}
    >
      {said.opens ? (
        <Button size="sm" variant="outline" onClick={() => ask({ is: "start" })}>
          {t("popup.open")}
        </Button>
      ) : null}
    </Notice>
  );
}
/** What the person still has to say: a permission taken back, or a question of the first page. */
function Left() {
  const s = useSettings();
  const standing = useTold("standing");
  const [lost, bigLost] = [useTold("lost"), useTold("bigLost")];
  const denied = useTold("denied");
  if (lost)
    return (
      <Notice tone="warning" title={t("popup.lost")} text={t("popup.lostText")}>
        <Button size="sm" onClick={() => void askFor({ where: "all" })}>
          {t("popup.allow")}
        </Button>
      </Notice>
    );
  if (bigLost)
    return (
      <Notice
        tone="warning"
        title={t("popup.lost")}
        text={t(bigLost === "paused" ? "popup.bigPausedText" : "popup.bigLostText")}
      >
        <Button size="sm" onClick={() => void askForFiles({ big: s.big })}>
          {t("popup.allow")}
        </Button>
      </Notice>
    );
  // The browser closed the window that asked, so the no is told here.
  if (denied === "files")
    return (
      <Notice title={t("popup.filesDenied")}>
        <Button size="sm" onClick={() => void askForFiles({ big: { ...s.big, on: true } })}>
          {t("settings.allow")}
        </Button>
      </Notice>
    );
  if (denied) return <Notice title={t("first.denied")} />;
  const left = questionsLeft(s).length;
  if (left === 0 || standing === undefined) return null;
  return (
    <Notice tone="primary" title={t("popup.finish")} text={t("popup.left", { count: left })}>
      <Button
        size="sm"
        onClick={() => {
          ask({ is: "first" });
          window.close();
        }}
      >
        {t("popup.finishButton")}
      </Button>
    </Notice>
  );
}

const Section = ({ name, children }: { name: string; children: ReactNode }) => (
  <section aria-label={name} className="pt-1.5">
    <h2 className="px-3 pb-1.5 text-xs font-semibold text-muted-foreground">{name}</h2>
    {children}
  </section>
);
/** `all`: they are a list's, and each is picked from the start. */
const toWindow = (title: string, things: ReadonlyArray<Thing>, all = false) => {
  ask({ is: "window", pick: { title, things, ...(all ? { all: true } : {}) } });
};
const several = (of: Thing) => ask({ is: "window", pick: { title: of.title, several: of } });

/** The page as a link, as if it were pasted into Arroxy. */
const AskWhole = ({ page }: { page: PageLook }) => (
  <Button
    size="sm"
    variant="outline"
    onClick={() => several({ link: page.url, title: page.title, kind: "video" })}
  >
    {t("popup.ask")}
  </Button>
);
function Page({ choose }: { choose: (t: Thing) => void }) {
  const page = useTold("page");
  const host = useTold("host") ?? "";
  const name = t("popup.here");
  if (page === undefined)
    return (
      <Section name={name}>
        <div className="flex gap-3 px-3" aria-busy>
          <Skeleton className="h-14 w-25" />
          <Skeleton className="h-4 flex-1" />
        </div>
      </Section>
    );
  if (page === null)
    return (
      <Section name={name}>
        <p className="px-3">{t("popup.closed")}</p>
      </Section>
    );
  const [first] = page.things;
  if (!first)
    return (
      <Section name={name}>
        <p className="px-3">{t("popup.nothing")}</p>
        <div className="px-3 pt-2">
          <AskWhole page={page} />
        </div>
        <NoButton page={page} host={host} />
      </Section>
    );
  if (page.shape === "list")
    return (
      <Section name={name}>
        <Many page={page} />
      </Section>
    );
  const count = page.things.length;
  const pickAll = (
    <Button size="sm" variant="outline" onClick={() => toWindow(page.title, page.things)}>
      {t("popup.pickAll", { count })}
    </Button>
  );
  const main = mainOf(page.things);
  if (main)
    return (
      <Section name={name}>
        <One thing={main} at={page.at} choose={choose} site={host} />
        {count > 1 ? <div className="px-3 pt-2">{pickAll}</div> : null}
        {page.beside?.things.length ? (
          <div className="mx-3 mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <ListVideo className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t("popup.beside", { count: page.beside.things.length })}
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => toWindow(page.beside!.title, page.beside!.things, true)}
            >
              {t("popup.pick")}
            </Button>
          </div>
        ) : null}
        <NoButton page={page} host={host} />
      </Section>
    );
  return (
    <Section name={t("popup.hereCount", { count })}>
      <ul>
        {page.things.slice(0, LISTED).map((x) => (
          <Small key={x.link} thing={x} />
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 px-3 pt-1.5">
        {pickAll}
        {page.things.every((x) => x.rank === "linked") ? <AskWhole page={page} /> : null}
      </div>
      <NoButton page={page} host={host} />
    </Section>
  );
}
/** Where a video stands and no button may: one press brings it. */
function NoButton({ page, host }: { page: PageLook; host: string }) {
  const s = useSettings();
  const privately = useTold("privately");
  const shut = useTold("shut") ?? [];
  if (!page.player || (standsAt(s, host) && (s.where === "all" || !isIn(shut, host)))) return null;
  const hidden = s.hidden.filter((h) => host !== h && !host.endsWith(`.${h}`));
  const here = {
    where: "picked" as const,
    hidden,
    sites: [...new Set([...s.sites, siteOf(host)])],
  };
  /** The browser is asked nothing for a private window, whose choice holds for its tab alone. */
  const asks = s.where !== "all" && !privately;
  const show = () =>
    asks
      ? void askFor(here, host)
      : ask({ is: "set", settings: s.where === "all" ? { hidden } : here });
  return (
    <div className="mx-3 mt-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <EyeOff className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t("popup.noButton", { site: host })}</span>
        <Button size="xs" variant="outline" onClick={show}>
          {t("popup.showHere")}
        </Button>
      </div>
      {asks ? <p className="mt-1.5">{t("first.tells")}</p> : null}
    </div>
  );
}

/** Whether this site's big files go to Arroxy, where the person lets it take them. */
function FilesHere() {
  const { big } = useSettings();
  const host = useTold("host") ?? "";
  const privately = useTold("privately");
  const lost = useTold("bigLost") !== undefined;
  if (!big.on || lost || host === "" || privately) return null;
  const not = big.not.filter((h) => host !== h && !host.endsWith(`.${h}`));
  const left = not.length < big.not.length;
  return (
    <div className="mx-3 mt-2 flex items-center gap-2 text-xs text-muted-foreground">
      <FileDown className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {t(left ? "popup.filesLeft" : "popup.filesTaken")}
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          ask({ is: "set", settings: { big: { ...big, not: left ? not : [...not, host] } } })
        }
      >
        {t(left ? "popup.takeHere" : "popup.notHere")}
      </Button>
    </div>
  );
}

const NEW: Mark = { is: "new" };
/** A picture of the page's own video, cut from what the window shows; it stays in this window. */
const useShot = (at: Box | undefined): string | undefined => {
  const [shot, setShot] = useState<string>();
  useEffect(() => {
    if (!at || at.width < 1 || at.height < 1) return;
    let over = false;
    void (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;
      const url = await browser.tabs.captureVisibleTab(tab.windowId, {
        format: "jpeg",
        quality: 70,
      });
      const img = new Image();
      img.src = url;
      await img.decode();
      const dots = img.naturalWidth / at.wide;
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [200, 112];
      const size = Math.max(200 / at.width, 112 / at.height);
      const [w, h] = [200 / size, 112 / size];
      canvas
        .getContext("2d")!
        .drawImage(
          img,
          (at.x + (at.width - w) / 2) * dots,
          (at.y + (at.height - h) / 2) * dots,
          w * dots,
          h * dots,
          0,
          0,
          200,
          112,
        );
      if (!over) setShot(canvas.toDataURL("image/jpeg", 0.8));
    })().catch(() => {});
    return () => {
      over = true;
    };
  }, [at]);
  return shot;
};
function One({
  thing,
  at,
  site,
  choose,
}: {
  thing: Thing;
  at: Box | undefined;
  site: string;
  choose: (t: Thing) => void;
}) {
  const m = useTold("marks")?.[thing.link] ?? NEW;
  const given = useTold("given");
  const shot = useShot(at);
  return (
    <div className="px-3">
      <div className="flex gap-3">
        <Pic kind={thing.kind} secs={thing.secs} src={shot} className="h-14 w-25" />
        <div className="min-w-0">
          <p className="line-clamp-2 font-medium wrap-anywhere">
            <bdi>{thing.title}</bdi>
          </p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">
            {shortOf(m, site) || site}
          </p>
        </div>
      </div>
      {m.is === "new" && (thing.live || thing.locked) ? (
        <p className="mt-2 flex gap-2 text-xs text-muted-foreground">
          {thing.locked ? <LockKeyhole className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : null}
          {thing.locked ? t("popup.locked", { site }) : t("popup.live")}
        </p>
      ) : null}
      {m.is === "several" ? (
        <Button className="mt-2 w-full" onClick={() => several(thing)}>
          {t("popup.choose")}
        </Button>
      ) : m.is === "new" ? (
        <div className="mt-2 flex gap-2">
          <Button
            className="min-w-0 flex-1 shrink"
            onClick={() => ask({ is: "take", things: [thing] })}
          >
            <ArrowDownToLine aria-hidden />
            <span className="truncate">
              {given
                ? t("popup.downloadWith", { profile: profileName(given) })
                : t("popup.download")}
            </span>
          </Button>
          <Button variant="outline" onClick={() => choose(thing)}>
            {t("popup.choose")}
          </Button>
        </div>
      ) : m.is === "done" || m.is === "had" ? (
        <Button
          className="mt-2"
          variant="outline"
          onClick={() => ask({ is: "take", things: [thing], again: true })}
        >
          {t("popup.again")}
        </Button>
      ) : null}
    </div>
  );
}
function Small({ thing }: { thing: Thing }) {
  const m = useTold("marks")?.[thing.link] ?? NEW;
  return (
    <li className="flex items-center gap-3 px-3 py-1">
      <Pic kind={thing.kind} secs={thing.secs} className="h-8 w-13" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={thing.title}>
          <bdi>{thing.title}</bdi>
        </p>
        <p className="truncate text-xs text-muted-foreground tabular-nums">
          {shortOf(m, URL.parse(thing.link)?.hostname ?? "")}
        </p>
      </div>
      {m.is === "new" ? (
        <IconButton
          label={t("popup.one", { title: thing.title })}
          onClick={() => ask({ is: "take", things: [thing] })}
        >
          <ArrowDownToLine />
        </IconButton>
      ) : m.is === "several" ? (
        <Button size="xs" variant="outline" onClick={() => several(thing)}>
          {t("row.choose")}
        </Button>
      ) : null}
    </li>
  );
}
/** A list's own page: Arroxy lists it whole, where the page shows only what it has loaded. */
function Many({ page }: { page: PageLook }) {
  const count = page.things.length;
  return (
    <div className="px-3">
      <div className="flex items-center gap-3">
        <span className="grid h-14 w-25 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <ListVideo className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="line-clamp-2 font-medium wrap-anywhere">
            <bdi>{page.title}</bdi>
          </p>
          <p className="text-xs text-muted-foreground">{t("popup.videos", { count })}</p>
        </div>
      </div>
      <Button
        className="mt-2 w-full"
        onClick={() => several({ link: page.url, title: page.title, kind: "video" })}
      >
        {t("popup.pick")}
      </Button>
    </div>
  );
}

function Downloads() {
  const d = useTold("downloads");
  if (!d?.rows.length) return null;
  const name = t("popup.downloads");
  return (
    <div className="mt-2 border-t">
      <Section name={name}>
        <ul>
          {d.rows.map((r) => (
            <DownloadRow key={r.id} r={r} />
          ))}
        </ul>
        {d.total > d.rows.length ? (
          <div className="px-3 pt-1">
            <Button size="sm" variant="outline" onClick={() => ask({ is: "show" })}>
              {t("popup.allOf", { count: d.total })}
            </Button>
          </div>
        ) : null}
      </Section>
    </div>
  );
}
