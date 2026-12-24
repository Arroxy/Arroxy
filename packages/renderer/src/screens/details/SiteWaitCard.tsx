// A download's wait for its site (`siteWaitOf`): the mascot in its mood with
// the time until the next try, the wait's title, one sentence, and the ways past it.
import { SplitButton, type More } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { WaitPicture } from "@/components/wait-picture/WaitPicture";
import { useText } from "@/i18n";
import type { Action } from "@/store";
import { useActionText } from "@/view/action";
import { describedByHeld, isHeld } from "@/view/held";
import { moodOf, roundsOf, type SiteWait } from "@/view/siteWait";

export function SiteWaitCard({
  wait,
  tryNow,
  more,
  signIn,
  act,
}: {
  wait: SiteWait;
  /** None while a try runs: the button stays, off, and keeps focus. */
  tryNow: Action | undefined;
  /** The other fixes, on Try now's arrow. */
  more: ReadonlyArray<More>;
  signIn: Action | undefined;
  act: (a: Action) => void;
}) {
  const x = useText();
  const label = useActionText();
  const { hold, trying } = wait;
  const { site, tool, own } = hold.params as {
    readonly site?: string;
    readonly tool?: string;
    readonly own?: boolean;
  };
  const mood = moodOf(wait);
  return (
    <div className="flex flex-col items-center rounded-lg border px-4 pt-5 pb-4 text-center">
      <WaitPicture mood={mood} trying={trying} rounds={roundsOf(wait)} site={site ?? ""} />
      <h3 className="mt-3 text-base font-semibold text-balance">
        <bdi dir={x.dir}>{x.code("hold", hold)}</bdi>
      </h3>
      <p className="mt-0.5 text-sm text-balance text-muted-foreground">
        {mood === "nap" && own !== true
          ? x.t("details.wait.napping", { tool: x.name.tool(tool ?? "") })
          : x.holdHelp(hold)}
      </p>
      {/* A try can take a while, so its Try now is drawn off, not only marked busy. */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2 [&_[aria-busy]]:opacity-50">
        <SplitButton
          label={label(tryNow ?? { code: "try_now", message: "Try now" })}
          onClick={() => tryNow && act(tryNow)}
          busy={trying || tryNow === undefined}
          disabled={tryNow !== undefined && isHeld(tryNow)}
          describedBy={tryNow && describedByHeld(tryNow)}
          moreLabel={x.t("pane.more")}
          more={more}
        />
        {signIn ? (
          <Button size="sm" variant="outline" onClick={() => act(signIn)} disabled={isHeld(signIn)}>
            {label(signIn)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
