// What the window shows while it can't reach a ready core (ARCHITECTURE.md,
// Daemon, "Startup state"): starting, updating its database, stopping,
// failed with its reason, hung, which only Force stop ends, stopped without
// draining (lost), stopped cleanly, which says how to start it again
// from anywhere, or, in a browser, none running (absent).
// Only the app asks about a hung core, as of any other.
// The ways out are the desktop app's: the window offers the answers of the
// question the app asks about its core in a dialog of its own, and its
// Restart, Force stop and Quit answer it (packages/shell/src/question.ts).
// A window in a browser only says what it sees, and that whoever runs
// Arroxy, wherever it runs, can start it again.
import { CircleAlert, Loader, Power } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppAnswer, AppQuestion } from "@arroxy/client/bridge";
import { notKilledText } from "@arroxy/client/text";
import { Mascot } from "@/components/mascot";
import { Button } from "@/components/ui/button";
import { UpdateDetails } from "@/components/update-details";
import { type AppResult, type Coded, type Connection, type Shell, useStore } from "@/store";
import { useText } from "@/i18n";
import { useAct, useActionText } from "@/view/action";
import { useUpdate } from "@/view/update";

type NotReady = Exclude<Connection, { _tag: "ready" }>;

// The question the app asks about its core, open now, and the largest
// number of any the window has seen, open or closed since.
type Asked = { readonly open: AppQuestion | undefined; readonly latest: number };

const useQuestion = (shell: Shell | undefined): Asked => {
  const [asked, setAsked] = useState<Asked>({ open: undefined, latest: 0 });
  useEffect(() => {
    if (!shell) return;
    let heard = false;
    const see = (open: AppQuestion | undefined) =>
      setAsked((a) => ({ open, latest: Math.max(a.latest, open?.id ?? 0) }));
    const off = shell.app.on((q) => {
      heard = true;
      see(q);
    });
    // What was open before the window listened, unless it heard since.
    void shell.app.question().then(
      (q) => heard || see(q),
      () => {},
    );
    return off;
  }, [shell]);
  return asked;
};

// The app's verbs: the open question's answers, the way on first.
const verbsOf = (asked: Asked): ReadonlyArray<AppAnswer> => asked.open?.answers ?? [];

// What the app answered the window's last verb, or why it couldn't, with
// the state, the question open and the latest one seen when it was asked.
type Said = {
  readonly in: NotReady["_tag"];
  readonly q: number | undefined;
  readonly latest: number;
} & (AppResult | { readonly _tag: "refused"; readonly reason: string });

// How long the core has answered before a start still under way offers a
// newer Arroxy: past any that goes well.
const STUCK_MS = 5000;

// A newer Arroxy, while the core answers but one of the window's lists
// doesn't come, as when a record can't be read: the newer one may be what
// mends the start.  The update's bar isn't here, and the sidebar's item
// leads to Settings, which this screen covers.
function NewerArroxy() {
  const x = useText();
  const u = useUpdate();
  const act = useAct();
  const label = useActionText();
  const [stuck, setStuck] = useState(false);
  const [busy, setBusy] = useState(false);
  // The offer comes with the queue's record, the core's first answer here.
  const answered = u !== undefined;
  useEffect(() => {
    if (!answered) return;
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, [answered]);
  if (!stuck || u === undefined) return null;
  const next = u.next;
  return (
    <section
      aria-label={x.t("update.label")}
      className="flex w-full flex-col items-center gap-2 text-sm"
    >
      <p role="status">
        {x.t(`settings.update.${u.byHand ? "steps" : u.state === "failed" ? "offered" : u.state}`, {
          version: u.version,
        })}
      </p>
      <div className="flex w-full flex-col items-center text-xs text-muted-foreground">
        <UpdateDetails />
        {u.failure ? <p>{x.code("notice", u.failure)}</p> : null}
      </div>
      {next ? (
        <Button
          size="sm"
          variant={u.state === "downloading" ? "outline" : "default"}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void act(next).finally(() => setBusy(false));
          }}
        >
          {label(next)}
        </Button>
      ) : null}
    </section>
  );
}

export function StartupScreen({ c }: { c: NotReady }) {
  const s = useStore();
  const x = useText();
  const shell = s.shell;
  const asked = useQuestion(shell);
  const [doing, setDoing] = useState<ReadonlySet<AppAnswer>>(new Set());
  const [said, setSaid] = useState<Said>();
  // An answer is about the moment it was given: a new state says its own,
  // and once a newer question opens, the app's answer is that question.
  const now = useRef({ tag: c._tag, latest: asked.latest });
  now.current = { tag: c._tag, latest: asked.latest };
  useEffect(() => setSaid(undefined), [c._tag]);
  const current = said?.in === c._tag && said.latest === asked.latest ? said : undefined;
  // Once the app answered that its core starts again or runs, the window
  // shows that until the core says more, with Quit as the way out.
  const again =
    asked.open === undefined && (current?._tag === "restarting" || current?._tag === "running")
      ? current._tag
      : undefined;
  // Why the app couldn't do what the window asked, for as long as the
  // question it was asked under stays open; why Force stop couldn't end the
  // core, from the question the app asks again.
  const alert =
    asked.open?.notKilled ??
    (current !== undefined &&
    current.q === asked.open?.id &&
    (current._tag === "refused" || current._tag === "not_killed")
      ? current
      : undefined);
  const busy =
    again !== undefined || c._tag === "starting" || c._tag === "migrating" || c._tag === "stopping";
  // An unreadable frame is no question the app asks, but Quit is still the way out.
  const verbs = !shell
    ? []
    : again !== undefined || (c._tag === "unreadable" && asked.open === undefined)
      ? (["quit"] as const)
      : verbsOf(asked);
  const run = (v: AppAnswer) => {
    if (!shell) return;
    const at = { in: c._tag, q: asked.open?.id, latest: asked.latest };
    setDoing((d) => new Set(d).add(v));
    const answered: Promise<AppResult | undefined> =
      v === "quit"
        ? shell.app.quit(at.q).then(() => undefined)
        : v === "restart"
          ? shell.app.restart(at.q)
          : shell.app.forceStop(at.q);
    const still = () => now.current.tag === at.in && now.current.latest === at.latest;
    void answered
      .then(
        (r) => r && still() && setSaid({ ...at, ...r }),
        (e: unknown) => still() && setSaid({ ...at, _tag: "refused", reason: x.failure(e) }),
      )
      .finally(() =>
        setDoing((d) => {
          const left = new Set(d);
          left.delete(v);
          return left;
        }),
      );
  };
  // Quit cuts short whatever else the window asked; nothing else stops it.
  const disabled = (v: AppAnswer) => doing.has(v) || (v !== "quit" && doing.has("quit"));
  // A failed start's details, as the window has them, since no core
  // answers to gather diagnostics: the code, its words and its parameters.
  const copy = (reason: Coded) => {
    const details = JSON.stringify(
      { failed: { code: reason.code, message: reason.message, params: reason.params } },
      null,
      2,
    );
    void (navigator.clipboard?.writeText(details) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) =>
        s.toast({
          key: copied ? "startup.copied" : "startup.notCopied",
          values: { code: reason.code },
        }),
      );
  };
  // A failed start's advice, where this window has words for its code.
  const advice =
    c._tag === "failed" ? x.t(`startup.failed.why.${c.reason.code}`, { defaultValue: "" }) : "";
  // The column's top part (what happened and the ways out) sits in the
  // middle of the pane; what hangs below it (an answer, the error code) grows
  // downward, so an answer appearing never moves the buttons.
  return (
    <div
      data-ground="panel"
      className="grid h-full min-w-0 flex-1 grid-rows-[1fr_auto_1fr] justify-items-center overflow-auto bg-background p-6"
    >
      <div
        className="row-start-2 flex w-full max-w-sm flex-col items-center gap-3 text-center"
        role="status"
      >
        {busy ? (
          <>
            {/* Gone in a window too short for it, where the column would
                scroll with nothing a keyboard could scroll it by. */}
            <Mascot pose="main" className="h-28 [@media(max-height:360px)]:hidden" />
            <Loader className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </>
        ) : c._tag === "stopped" || c._tag === "absent" ? (
          <Power className="size-8 text-muted-foreground" aria-hidden />
        ) : (
          <CircleAlert className="size-8 text-destructive" aria-hidden />
        )}
        <h1 className="text-base font-semibold">
          {x.t(again === undefined ? `startup.${c._tag}.title` : `startup.answer.${again}`)}
        </h1>
        {again !== undefined ? null : c._tag === "migrating" ? (
          <>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={x.t("startup.migrating.title")}
            >
              <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
            </div>
            <p className="text-sm text-muted-foreground">{x.t("startup.migrating.text")}</p>
          </>
        ) : c._tag === "failed" ? (
          // What went wrong, then what to do about it, close together.
          <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
            <p>{x.code("boot_failure", c.reason)}</p>
            {advice ? <p>{advice}</p> : null}
          </div>
        ) : busy ? null : (
          <p className="text-sm text-muted-foreground">
            {/* A browser offers no Force stop or Restart, and may be on the core's own computer.
                No core running is a browser's state alone: what it says is a browser's. */}
            {x.t(
              (shell && c._tag !== "absent") || c._tag === "stopped"
                ? `startup.${c._tag}.text`
                : `startup.${c._tag}.browser`,
            )}
          </p>
        )}
        {verbs.length > 0 ? (
          <div className="flex flex-wrap justify-center gap-2">
            {verbs.map((v, i) => (
              <Button
                key={v}
                size="sm"
                // The question's way on first, as its dialog's default.
                variant={i === 0 && again === undefined ? "default" : "outline"}
                disabled={disabled(v)}
                aria-busy={doing.has(v) || undefined}
                onClick={() => run(v)}
              >
                {doing.has(v) && v !== "quit" ? (
                  <Loader className="animate-spin" aria-hidden />
                ) : null}
                {x.t(
                  v === "restart" && c._tag === "lost"
                    ? "startup.lost.restart"
                    : `startup.verb.${v}`,
                )}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="row-start-3 flex w-full max-w-sm flex-col items-center gap-3 self-start pt-3 text-center">
        {c._tag === "starting" && again === undefined ? <NewerArroxy /> : null}
        {alert !== undefined ? (
          // Under the title, never above it in weight: the mark is red, the
          // words muted, as the failed state's reason and advice are.
          <p className="flex gap-1.5 text-start text-xs text-muted-foreground" role="alert">
            <CircleAlert className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
            <span>
              {alert._tag === "refused"
                ? x.t("startup.answer.refused", { reason: alert.reason })
                : notKilledText(x.t, alert)}
            </span>
          </p>
        ) : null}
        {c._tag === "failed" && again === undefined ? (
          // Support material, below the way out: the code, and Copy details.
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
            <span>
              {x.t("startup.failed.code")}{" "}
              <span className="font-mono" dir="ltr">
                {c.reason.code}
              </span>
            </span>
            <Button size="xs" variant="outline" onClick={() => copy(c.reason)}>
              {x.t("startup.verb.copy_diagnostics")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
