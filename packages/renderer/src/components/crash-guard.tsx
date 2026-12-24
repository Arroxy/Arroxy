// A part of the window that fails alone: a screen, the side pane, the editor
// pane, the paste bar, and last the window itself.  An error while drawing it
// shows a short message in its place, focused, with Reload, which draws the
// part afresh, focus going to its first control, and, where the core takes
// feedback, Send feedback, which opens the feedback form, while the rest of
// the window goes on working.  A pane's own close is inside what
// failed, so a pane's message has Close too.  Without one, React unmounts the
// whole window on any render error, leaving it blank.  Each error caught goes
// to the core, which keeps it among the diagnostics a person sends with
// feedback, so Send feedback opens the form once the core has it; React
// itself logs it to the console, with its component stack.
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { MessageSquare, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { column } from "@/components/page";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { reportCrash } from "@/store";
import { CallRefused } from "@arroxy/client/live";
import { useFeedbackPane } from "@/view/nav";
import { TopStrip, useTopRow } from "@/view/topRow";

// What Tab stops at.
const FOCUSABLE = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type=hidden])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "summary",
  "[contenteditable='']",
  "[contenteditable=true]",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");
// How long a reloaded part may take to draw its first control.
const FOCUS_WAIT_MS = 10_000;

// The message in a failed part's place, focused as it shows.
function Stopped({ className, children }: { className: string; children: ReactNode }) {
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => self.current?.focus(), []);
  return (
    <div role="alert" tabIndex={-1} ref={self} className={className}>
      {children}
    </div>
  );
}

class Guard extends Component<
  {
    children: ReactNode;
    failed: () => ReactNode;
    caught: (error: unknown, info: ErrorInfo) => void;
  },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    this.props.caught(error, info);
  }
  override render() {
    return this.state.failed ? this.props.failed() : this.props.children;
  }
}

/**
 * What a thrown value says of itself, for the core's diagnostics.  A call
 * the core refused says only its code: the core's words name what the
 * person asked for, such as a profile, unquoted, which the core's scrubbing
 * of a crash can't tell from the rest of the message.
 */
export const crashOf = (error: unknown, part: string) => {
  if (!(error instanceof Error)) return { message: String(error), part };
  const message =
    error instanceof CallRefused
      ? `refused: ${String(error.refusal["code"] ?? error.refusal["_tag"])}`
      : error.message;
  return {
    message,
    ...(error.stack === undefined
      ? {}
      : {
          stack:
            error.message === "" ? error.stack : error.stack.split(error.message).join(message),
        }),
    part,
  };
};

/**
 * Guards `children`, the part of the window named by `part`, a code the
 * diagnostics show, such as a screen's name; it is drawn afresh whenever
 * `part` or `at` changes, such as another screen or another download in a
 * pane.  `close` gives the message a Close, for a pane; `feedback` false
 * leaves out Send feedback where the feedback form is what failed or can't
 * open (the guard leaves it out itself where the core takes no feedback);
 * `row` draws the message as one line, for a bar in the screen's column.
 */
export function CrashGuard({
  part,
  at,
  close,
  feedback = true,
  row = false,
  children,
}: {
  part: string;
  at?: string;
  close?: () => void;
  feedback?: boolean;
  row?: boolean;
  children: ReactNode;
}) {
  const x = useText();
  const pane = useFeedbackPane();
  const top = useTopRow();
  // Reload draws the part from scratch, its state gone with the error.
  const [round, setRound] = useState(0);
  // The last crash's report on its way to the core.
  const told = useRef<Promise<void>>(Promise.resolve());
  // After Reload, focus goes to the redrawn part's first control, found
  // between marks before and after it, as the message that had it is gone;
  // a part that draws its controls later gets it once one shows, unless the
  // part failed again, whose message takes it, or the person put it
  // somewhere first.
  const start = useRef<HTMLSpanElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const reloaded = useRef(false);
  useEffect(() => {
    if (!reloaded.current) return;
    reloaded.current = false;
    const settled = () => {
      if (document.activeElement !== null && document.activeElement !== document.body) return true;
      for (
        let el = start.current?.nextElementSibling;
        el && el !== end.current;
        el = el.nextElementSibling
      )
        for (const c of [el, ...el.querySelectorAll(FOCUSABLE)])
          if (c instanceof HTMLElement && c.matches(FOCUSABLE)) {
            c.focus();
            if (document.activeElement === c) return true;
          }
      return false;
    };
    const parent = start.current?.parentElement;
    if (settled() || !parent) return;
    const watch = new MutationObserver(() => settled() && stop());
    const timer = setTimeout(() => stop(), FOCUS_WAIT_MS);
    const stop = () => {
      watch.disconnect();
      clearTimeout(timer);
    };
    watch.observe(parent, { childList: true, subtree: true, attributes: true });
    return stop;
  }, [round]);
  return (
    <>
      <span hidden ref={start} />
      <Guard
        key={`${part} ${at ?? ""} ${round}`}
        caught={(error, info) => {
          told.current = reportCrash({
            ...crashOf(error, part),
            ...(info.componentStack ? { componentStack: info.componentStack } : {}),
          });
        }}
        failed={() => {
          const stopped = (
            <Stopped
              className={cn(
                "flex items-center gap-3 text-sm outline-none",
                row
                  ? cn("flex-wrap py-2", column)
                  : "min-h-0 flex-1 flex-col justify-center p-6 text-center",
              )}
            >
              <p>{x.t("crash.stopped")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    reloaded.current = true;
                    setRound((r) => r + 1);
                  }}
                >
                  <RotateCw aria-hidden />
                  {x.t("crash.reload")}
                </Button>
                {feedback && pane.offered ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void told.current.then(() => pane.show())}
                  >
                    <MessageSquare aria-hidden />
                    {x.t("crash.feedback")}
                  </Button>
                ) : null}
                {close ? (
                  <Button variant="outline" size="sm" onClick={close}>
                    <X aria-hidden />
                    {x.t("crash.close")}
                  </Button>
                ) : null}
              </div>
            </Stopped>
          );
          if (row) return stopped;
          return (
            <div data-ground="panel" className="flex min-h-0 min-w-0 flex-1 flex-col">
              {/* In place of the top row that failed with the rest. */}
              {top || part === "root" ? <TopStrip /> : null}
              {stopped}
            </div>
          );
        }}
      >
        {children}
      </Guard>
      <span hidden ref={end} />
    </>
  );
}
