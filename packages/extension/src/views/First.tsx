// The page that opens after an install: that the app is there, then the two
// questions whose answers the button needs.  No answer is picked beforehand,
// and each can wait.

import { Check, Download, Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Figure } from "@/components/mascot/Figure";
import { Button } from "@/components/ui/button";
import { RadioApart } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { chosen, questionsLeft } from "../background/settings.ts";
import type { Question, Settings } from "../kinds.ts";
import { bytes, t } from "../words.ts";
import { askFor, askForFiles } from "./bits.tsx";
import { Practice, Scene } from "./Practice.tsx";
import { calmAsShown } from "./calm.ts";
import { SITE, standingWords } from "./standing.ts";
import { ask, useSettings, useTold } from "./store.ts";

/** How long the page waits before it says what else may keep Arroxy away. */
const SLOW_MS = 60_000;
declare const __HOST_NAME__: string;
const LINUX = navigator.userAgent.includes("Linux");
/**
 * Ubuntu asks by itself whether its packaged Firefox may reach an app, and
 * keeps a no for good, which the browser tells us as no app at all.  So where
 * that may be why, the page says how to be asked again.
 */
const ASKS = LINUX && navigator.userAgent.includes("Firefox");
const ASK_AGAIN = `flatpak permission-remove webextensions ${__HOST_NAME__} snap.firefox`;
const poses = { hi: [116, 7.46], choosing: [104, 1.36], finished: [145, 21.5] } as const;
function Star({ pose, className }: { pose: keyof typeof poses; className?: string }) {
  const [width, left] = poses[pose];
  return (
    <svg
      viewBox={`0 0 ${width} 127`}
      aria-hidden
      data-wave={pose === "hi" ? "on" : undefined}
      className={cn("h-20 shrink-0 overflow-visible", className)}
    >
      <g transform={`translate(${left} 9.47) scale(0.2798)`}>
        <Figure pose={pose} />
      </g>
    </svg>
  );
}
const quiet =
  "rounded text-muted-foreground underline outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40";

function Page({
  pose,
  over,
  title,
  text,
  children,
  foot,
}: {
  pose: keyof typeof poses;
  over: string;
  title: string;
  text: string;
  children?: ReactNode;
  foot?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  // A new step is read out from its heading; the page's own first isn't grabbed.
  useEffect(() => {
    if (!first.current) heading.current?.focus();
    first.current = false;
  }, [title]);
  return (
    <main className="flex min-h-screen flex-col bg-background font-sans text-sm text-foreground">
      <div className="m-auto flex w-full max-w-5xl flex-col items-center gap-7 px-6 py-6 has-[[data-practice]]:gap-4 has-[[data-practice]]:py-3">
        <header className="flex flex-col items-center gap-1 text-center">
          <Star pose={pose} className="mb-2" />
          <p className="font-medium text-primary">{over}</p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-3xl font-semibold text-balance outline-none max-[720px]:text-2xl"
          >
            {title}
          </h1>
          <p className="mt-1 max-w-2xl text-base text-muted-foreground">{text}</p>
        </header>
        {children}
        <footer className="flex flex-col items-center gap-3">{foot}</footer>
      </div>
    </main>
  );
}
const big = "h-11 min-w-56 px-8 text-base";

/** Three sites at a glance, and which of them have the button. */
const Sites = ({ has, toolbar }: { has: ReadonlyArray<boolean>; toolbar?: boolean }) => (
  <span
    className="pointer-events-none flex gap-2.5 max-[720px]:w-56 max-[520px]:hidden"
    aria-hidden
  >
    {has.map((on, i) => {
      const style = { animationDelay: `${600 + i * 180}ms` };
      return (
        <span key={i} className="flex-1 overflow-hidden rounded-lg border bg-background">
          <span className="flex h-5 items-center justify-end gap-1 border-b bg-muted px-1.5">
            <i className="h-1.5 flex-1 rounded-full bg-muted-foreground/25" />
            {toolbar ? (
              <span className="first-pop" style={style}>
                <AppMark className="size-3.5" />
              </span>
            ) : null}
          </span>
          <span className="flex h-7 items-center justify-end px-1.5">
            {on ? (
              <span
                className="first-pop flex h-4.5 items-center justify-center rounded-full bg-primary px-2.5 text-primary-foreground"
                style={style}
              >
                <Download className="size-3" strokeWidth={3} />
              </span>
            ) : null}
          </span>
          <Scene art={i} className="aspect-[4/3] w-full" />
        </span>
      );
    })}
  </span>
);
function Answer({
  i,
  group,
  name,
  text,
  hint,
  on,
  other,
  pick,
  picture,
}: {
  i: number;
  group: string;
  name: string;
  text: string;
  hint?: string;
  on: boolean;
  /** Another one is picked. */
  other: boolean;
  pick: () => void;
  picture?: ReactNode;
}) {
  return (
    <RadioApart
      group={group}
      label={[name, text, hint].filter(Boolean).join(" ")}
      checked={on}
      onPick={pick}
      style={{ animationDelay: `${150 + i * 90}ms` }}
      className={cn(
        "first-card flex flex-1 flex-col gap-4 rounded-2xl border-2 p-4 transition-[border-color,background-color,opacity,box-shadow] duration-200 max-[720px]:flex-row max-[720px]:items-center",
        on
          ? "border-primary bg-primary/10 shadow-md"
          : "border-field bg-card hover:border-primary hover:shadow-lg",
        other && "opacity-65 hover:opacity-100",
      )}
    >
      {picture}
      <span className="pointer-events-none flex items-start gap-3">
        <span
          className={cn(
            "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border-2",
            on ? "border-primary bg-primary text-primary-foreground" : "border-field bg-background",
          )}
        >
          {on ? <Check className="size-4" aria-hidden /> : null}
        </span>
        <span>
          <span className="block text-base font-semibold">{name}</span>
          <span className="mt-0.5 block text-muted-foreground">{text}</span>
          {hint ? (
            <span className="mt-2 block text-xs font-medium text-primary">{hint}</span>
          ) : null}
        </span>
      </span>
    </RadioApart>
  );
}

type Step = Question | "end";
const QUESTIONS: ReadonlyArray<Step> = ["where", "show", "big", "end"];
/** The next question with no answer yet, past `from`. */
const after = (s: Settings, from?: Step): Step =>
  questionsLeft(s).find(
    (q) => from === undefined || QUESTIONS.indexOf(q) > QUESTIONS.indexOf(from),
  ) ?? "end";
/** The questions there are for what was answered. */
const asked = (s: Settings): ReadonlyArray<Step> =>
  s.where === "off" && s.answered.includes("where") ? ["where", "big"] : ["where", "show", "big"];

/** Shown while the browser finds no Arroxy on this computer; it goes on by itself. */
function Need({ later }: { later: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const wait = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(wait);
  }, []);
  const steps =
    SITE === undefined
      ? ([["first.open", "first.openText"]] as const)
      : ([
          ["first.install", "first.installText"],
          ["first.once", "first.onceText"],
        ] as const);
  return (
    <Page
      pose="hi"
      over={t("first.before")}
      title={t("first.need")}
      text={t("first.needText")}
      foot={
        <button type="button" className={quiet} onClick={later}>
          {t("first.later")}
        </button>
      }
    >
      <ol className="w-full max-w-lg divide-y rounded-2xl border bg-card">
        {steps.map(([name, text], i) => (
          <li key={name} className="flex items-center gap-4 p-4">
            <div className="flex-1">
              <p className="text-base font-semibold">
                {steps.length === 1 ? t(name) : t("first.step", { number: i + 1, name: t(name) })}
              </p>
              <p className="text-muted-foreground">{t(text)}</p>
            </div>
            {i === 0 && SITE !== undefined ? (
              <Button
                size="lg"
                render={<a href={SITE} target="_blank" rel="noreferrer" />}
                nativeButton={false}
              >
                {t("popup.get")}
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      <div role="status" className="max-w-lg text-center">
        <p className="flex items-center justify-center gap-2 font-medium">
          <Loader2 className="size-4 text-primary motion-safe:animate-spin" aria-hidden />
          {t("first.waiting")}
        </p>
        <p className="mt-1 text-muted-foreground">{t(slow ? "first.slow" : "first.goesOn")}</p>
        {slow && LINUX ? (
          <p className="mt-3 text-muted-foreground">{t("first.slowLinux")}</p>
        ) : null}
        {slow && ASKS ? (
          <>
            <p className="mt-3 text-muted-foreground">{t("first.refused")}</p>
            <code className="mt-2 block rounded-lg bg-muted px-3 py-2 font-mono text-xs wrap-anywhere select-all">
              {ASK_AGAIN}
            </code>
          </>
        ) : null}
      </div>
    </Page>
  );
}

const Now = ({
  on,
  name,
  says,
  change,
}: {
  on: boolean;
  name: string;
  says: string;
  change: () => void;
}) => (
  <li className="flex items-center gap-3 px-4 py-3">
    <span
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full",
        on ? "bg-success text-background" : "border-2 border-field",
      )}
      aria-hidden
    >
      {on ? <Check className="size-3.5" /> : null}
    </span>
    <span className="flex-1">
      <span className="block font-medium">{name}</span>
      <span className="block text-muted-foreground">{says}</span>
    </span>
    <button
      type="button"
      className={quiet}
      onClick={change}
      aria-label={t("first.changeOf", { name })}
    >
      {t("first.change")}
    </button>
  </li>
);

const WHERE = {
  all: "first.every",
  picked: "first.picked",
  off: "first.nowhere",
} as const;
function Questions({ s }: { s: Settings }) {
  const [step, turn] = useState<Step>(() => after(s));
  const [where, setWhere] = useState<Settings["where"]>();
  const [show, setShow] = useState<Settings["show"]>();
  const [files, setFiles] = useState<boolean>();
  const [asking, setAsking] = useState(false);
  const [denied, setDenied] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  // In a low window it lies below the edge, and the browser's question hid the page.
  useEffect(() => {
    if (denied) status.current?.scrollIntoView({ block: "end" });
  }, [denied]);
  const go = (to: Step) => {
    setDenied(false);
    turn(to);
  };
  /** Waits for the person's answer to the browser's own question. */
  const allowed = async (asks: Promise<boolean>): Promise<boolean> => {
    setAsking(true);
    setDenied(false);
    const yes = await asks;
    setAsking(false);
    setDenied(!yes);
    return yes;
  };
  const answer = async () => {
    if (step === "show" && show) {
      ask({ is: "set", settings: { show } });
      return go(after(chosen(s, { show }), "show"));
    }
    if (step === "big" && files !== undefined) {
      const now = { big: { ...s.big, on: files } };
      if (files && !(await allowed(askForFiles(now)))) return;
      if (!files) ask({ is: "set", settings: now });
      return go("end");
    }
    if (step !== "where" || !where) return;
    const now = { where };
    if (where === "all") {
      if (!(await allowed(askFor(now)))) return;
    } else ask({ is: "set", settings: now });
    go(after(chosen(s, now), "where"));
  };
  if (step === "end") {
    const left = questionsLeft(s).length;
    const waiting = left > 0;
    return (
      <Page
        pose={waiting ? "choosing" : "finished"}
        over={t(waiting ? "first.forNow" : "first.done")}
        title={waiting ? t("first.readyLeft", { count: left }) : t("first.ready")}
        text={t("first.anyTime")}
        foot={
          <Button size="lg" className={big} onClick={() => window.close()}>
            {t("first.done")}
          </Button>
        }
      >
        <ul className="w-full max-w-lg divide-y rounded-2xl border bg-card">
          <Now
            on={s.where !== "off"}
            name={t("first.isOn")}
            says={t(s.answered.includes("where") ? WHERE[s.where] : "first.notYet")}
            change={() => go("where")}
          />
          {s.where === "off" ? null : (
            <Now
              on={s.answered.includes("show")}
              name={t("first.itShows")}
              says={t(
                !s.answered.includes("show")
                  ? "first.notYet"
                  : s.show === "always"
                    ? "first.always"
                    : "first.point",
              )}
              change={() => go("show")}
            />
          )}
          <Now
            on={s.big.on}
            name={t("first.files")}
            says={t(
              !s.answered.includes("big")
                ? "first.notYet"
                : s.big.on
                  ? "first.toArroxy"
                  : "first.toBrowser",
            )}
            change={() => go("big")}
          />
        </ul>
        <p className="text-center text-muted-foreground">{t("first.pin")}</p>
      </Page>
    );
  }
  const first = step === "where";
  const all = asked(s);
  const picked = { where, show, big: files }[step] !== undefined;
  const title = t(({ where: "first.where", show: "first.when", big: "first.big" } as const)[step]);
  return (
    <Page
      key={step}
      pose={first ? "hi" : "choosing"}
      over={t("first.question", { number: all.indexOf(step) + 1, of: all.length })}
      title={title}
      text={
        step === "big"
          ? t("first.bigText", { size: bytes(s.big.from) })
          : t(first ? "first.whereText" : "first.whenText")
      }
      foot={
        <>
          <Button
            size="lg"
            className={cn(
              big,
              "disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
            )}
            disabled={!picked || asking}
            onClick={() => void answer()}
          >
            {t(picked ? "first.continue" : "first.choose")}
          </Button>
          <div ref={status} className="flex min-h-5 scroll-mb-3 items-center" role="status">
            {asking ? (
              <p className="flex items-center gap-2 font-medium text-primary">
                <i className="first-nudge size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                {t("first.pressAllow")}
              </p>
            ) : denied ? (
              <p className="text-muted-foreground">{t("first.denied")}</p>
            ) : (
              <span className="flex gap-6">
                {first ? null : (
                  <button
                    type="button"
                    className={quiet}
                    onClick={() => go(all[all.indexOf(step) - 1] ?? "where")}
                  >
                    {t("first.back")}
                  </button>
                )}
                <button type="button" className={quiet} onClick={() => go(after(s, step))}>
                  {t("first.decide")}
                </button>
              </span>
            )}
          </div>
        </>
      }
    >
      {step !== "show" ? null : <Practice always={show === "always"} />}
      <div
        role="radiogroup"
        aria-label={title}
        className={cn("flex w-full gap-4 max-[720px]:flex-col", first || "max-w-3xl")}
      >
        {first ? (
          <>
            <Answer
              i={0}
              group="where"
              name={t("first.every")}
              text={t("first.everyText")}
              hint={t("first.asks")}
              on={where === "all"}
              other={where !== undefined && where !== "all"}
              pick={() => setWhere("all")}
              picture={<Sites has={[true, true, true]} />}
            />
            <Answer
              i={1}
              group="where"
              name={t("first.picked")}
              text={t("first.pickedText")}
              on={where === "picked"}
              other={where !== undefined && where !== "picked"}
              pick={() => setWhere("picked")}
              picture={<Sites has={[false, true, false]} />}
            />
            <Answer
              i={2}
              group="where"
              name={t("first.nowhere")}
              text={t("first.nowhereText")}
              on={where === "off"}
              other={where !== undefined && where !== "off"}
              pick={() => setWhere("off")}
              picture={<Sites has={[false, false, false]} toolbar />}
            />
          </>
        ) : step === "big" ? (
          <>
            <Answer
              i={0}
              group="big"
              name={t("first.toArroxy")}
              text={t("first.toArroxyText")}
              hint={t("first.asks")}
              on={files === true}
              other={files === false}
              pick={() => setFiles(true)}
            />
            <Answer
              i={1}
              group="big"
              name={t("first.toBrowser")}
              text={t("first.toBrowserText")}
              on={files === false}
              other={files === true}
              pick={() => setFiles(false)}
            />
          </>
        ) : (
          <>
            <Answer
              i={0}
              group="show"
              name={t("first.point")}
              text={t("first.pointText")}
              on={show === "point"}
              other={show === "always"}
              pick={() => setShow("point")}
            />
            <Answer
              i={1}
              group="show"
              name={t("first.always")}
              text={t("first.alwaysText")}
              on={show === "always"}
              other={show === "point"}
              pick={() => setShow("always")}
            />
          </>
        )}
      </div>
      {step !== "show" ? (
        <div className="-mt-2 max-w-2xl space-y-2 text-center text-muted-foreground">
          {first ? <p>{t("first.tells")}</p> : null}
          {/* Its room is kept, so nothing moves as it comes. */}
          <p className={cn("min-h-10", (first ? where === "all" : files === true) || "invisible")}>
            {t(first ? "first.warns" : "first.bigWarns")}
          </p>
        </div>
      ) : null}
    </Page>
  );
}

export function First() {
  const standing = useTold("standing");
  const settings = useTold("settings");
  const s = useSettings();
  const [later, setLater] = useState(false);
  /** The app wasn't there as the page opened: that it came is worth a word. */
  const [waited, setWaited] = useState(false);
  const missing = standing?.is === "missing";
  const isKnown = settings !== undefined && standing !== undefined && standing.is !== "unknown";
  useEffect(calmAsShown, [isKnown]);
  useEffect(() => {
    if (missing) setWaited(true);
  }, [missing]);
  if (!isKnown) return null;
  if (missing && !later) return <Need later={() => setLater(true)} />;
  const trouble = missing ? undefined : standingWords(standing);
  return (
    <>
      {waited && !later && !missing ? (
        <p
          role="status"
          className="fixed inset-x-0 top-4 z-10 mx-auto flex w-fit animate-out items-center gap-2 rounded-full border bg-popover px-4 py-2 font-sans text-sm font-medium shadow-lg delay-[4000ms] duration-500 fill-mode-forwards fade-out-0"
        >
          <Check className="size-4 text-success" aria-hidden />
          {t("first.isHere")}
        </p>
      ) : trouble?.wrong ? (
        <p
          role="status"
          className="border-b bg-warning/10 px-4 py-2 text-center font-sans text-sm text-foreground"
        >
          {trouble.title}
        </p>
      ) : null}
      <Questions s={s} />
    </>
  );
}
