// A notice the core sent, as every screen shows it: its words, Needs you's
// hand when it needs the user (DESIGN.md, task states), and its actions,
// one that starts a big or uncounted list's downloads asking the yes first.
import { Info, Star } from "lucide-react";
import { noticeWhy } from "@arroxy/client/text";
import { ActionIcon } from "@/components/action-icon";
import { Mascot } from "@/components/mascot";
import { Button } from "@/components/ui/button";
import { Mark } from "@/components/hint";
import { CodedText } from "@/components/coded";
import { useActionAsk } from "@/components/size-ask";
import { ToneIcon } from "@/components/task-bits";
import type { Action, Coded, Fill, WriteReport } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAct, useActionText } from "@/view/action";
import { describedByHeld, isHeld } from "@/view/held";

/** What a line needs of a task's or the core's notice. */
export type NoticeShown = Coded & {
  readonly id: string;
  readonly needsPerson?: boolean;
  readonly actions: ReadonlyArray<Action>;
};

/** A notice's mark: the mascot for the ask for feedback, a star for the star ask, else Info. */
export function NoticeIcon({ code, className }: { code: string; className?: string }) {
  if (code === "feedback_ask") return <Mascot pose="love" className={cn("size-5", className)} />;
  if (code === "star_ask")
    return <Star className={cn("size-4 shrink-0 text-warning", className)} aria-hidden />;
  return <Info className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-hidden />;
}

/**
 * `run`: how its actions go, such as asking first, settling with the
 * call's write report when it sent one; by default, straight to the core.
 */
export function NoticeLine({
  n,
  run,
  className,
  icon,
  words,
  buttons,
  after,
  children,
}: {
  n: NoticeShown;
  run?: (a: Action, fills?: ReadonlyArray<Fill>) => Promise<WriteReport | undefined> | undefined;
  className?: string | undefined;
  /** In place of its mark, unless it needs the user. */
  icon?: React.ReactNode;
  /** In place of its words, where a screen has shorter ones. */
  words?: string | undefined;
  /** The screen's own buttons, before Dismiss. */
  buttons?: React.ReactNode;
  /** Under its actions, such as what one of `buttons` shows. */
  after?: React.ReactNode;
  // More about the notice, on a line of its own under its words; its
  // actions then follow it, so a reader meets what explains them first.
  children?: React.ReactNode;
}) {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const { press, ask, button, line } = useActionAsk(run ?? act, n.actions);
  // Why it happened, which its words don't say: the reason it carries, or
  // what the tool said, under them.
  const why = noticeWhy(n);
  const more =
    why === undefined ? (
      children
    ) : (
      <>
        <span className="block text-xs wrap-anywhere text-muted-foreground">
          <bdi dir={"said" in why ? "auto" : x.dir}>
            {"said" in why ? why.said : <CodedText kind={why.kind} c={why.reason} />}
          </bdi>
        </span>
        {children}
      </>
    );
  const drawn = (of: ReadonlyArray<Action>) =>
    of.map((a) => (
      <Button
        key={a.code}
        ref={button(a.code)}
        size="xs"
        variant="outline"
        disabled={isHeld(a)}
        aria-describedby={describedByHeld(a)}
        onClick={() => void press(a)}
      >
        <ActionIcon code={a.code} />
        {label(a)}
      </Button>
    ));
  const actions = ask ?? (
    <>
      {drawn(n.actions.filter((a) => a.code !== "dismiss"))}
      {buttons}
      {drawn(n.actions.filter((a) => a.code === "dismiss"))}
    </>
  );
  return (
    <div
      ref={line}
      tabIndex={-1}
      className={cn("flex flex-wrap items-center gap-2 text-sm outline-none", className)}
    >
      {n.needsPerson ? (
        <Mark hint={x.t("notice.needsYou")}>
          <ToneIcon tone="person" />
        </Mark>
      ) : (
        (icon ?? <NoticeIcon code={n.code} />)
      )}
      {/* Its words keep a readable line (18rem, never more than is left beside
          the icon): where less is left beside the actions, the actions,
          together, wrap under the words. */}
      <span className="min-w-0 flex-1 basis-[min(18rem,calc(100%-1.5rem))]">
        <bdi dir={x.dir}>{words ?? <CodedText kind="notice" c={n} />}</bdi>
      </span>
      {more ? (
        <>
          <div className="basis-full ps-6">{more}</div>
          {ask || n.actions.length > 0 ? (
            <div className="flex basis-full flex-wrap items-center gap-2 ps-6">{actions}</div>
          ) : null}
        </>
      ) : (
        (ask ??
        (n.actions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null))
      )}
      {after ? <div className="basis-full ps-6">{after}</div> : null}
    </div>
  );
}
