// The buttons of a download's row while a wait keeps it from starting
// (`stuckOf`): the way past the wait, and why it waits.
import { Button } from "@/components/ui/button";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import type { Action, Task } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { routeFixOf } from "@/view/routeFix";
import type { SiteWait } from "@/view/siteWait";
import { firstFixOf } from "@/view/task";

/**
 * The fix the core names first for `t`'s wait, filled, and See why, which
 * opens the download's details. Where the core names none but the download
 * can be tried now, which may make its wait longer, See why leads and Try now
 * stands beside it, outlined. See why stands alone with no way past, with one that
 * deletes what is downloaded, which the details say, and where `whyOnly` says
 * another row speaks for this one.
 * In little room, a table's cell (`table`) included, only the first of the two
 * shows, and the status keeps its room: a press on the row opens the details.
 */
export function WaitButtons({
  t,
  wait,
  whyOnly,
  table,
  onOpen,
}: {
  t: Task;
  wait: SiteWait;
  whyOnly: boolean;
  table: boolean;
  onOpen: () => void;
}) {
  const x = useText();
  const label = useActionText();
  const act = useAct(t.ref.id);
  // While a try runs, its button stays in place, off, as the details' does.
  const tried: Action = { code: "try_now", message: "Try now" };
  const first = wait.trying ? tried : firstFixOf(t);
  const fix = whyOnly || first?.deletes ? undefined : first;
  const words = fix && label(fix);
  const tryToo = whyOnly || first ? undefined : t.actions.find((a) => a.code === "try_now");
  const size = table ? "max-w-28" : "max-w-60 @max-lg/list:max-w-40";
  const route = routeFixOf(t);
  const second = table ? "hidden" : "@max-lg/list:hidden";
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {fix && fix.code === route?.fix.code ? (
        // A route is asked first whether the site answers, which can take seconds.
        <WorkingButton
          key={fix.code}
          size="xs"
          tabIndex={-1}
          className={size}
          title={x.holdHelp(route.hold) ?? words}
          press={() => act(fix, [], "hold")}
        >
          <span className="truncate">{words}</span>
        </WorkingButton>
      ) : fix ? (
        <Button
          size="xs"
          tabIndex={-1}
          className={size}
          title={words}
          disabled={wait.trying}
          focusableWhenDisabled
          aria-busy={wait.trying || undefined}
          onClick={() => void act(fix, [], "hold")}
        >
          <span className="truncate">{words}</span>
        </Button>
      ) : null}
      <Button size="xs" variant="outline" tabIndex={-1} className={fix && second} onClick={onOpen}>
        {x.t("queue.seeWhy")}
      </Button>
      {tryToo ? (
        <Button
          size="xs"
          variant="outline"
          tabIndex={-1}
          className={second}
          onClick={() => void act(tryToo, [], "hold")}
        >
          {label(tryToo)}
        </Button>
      ) : null}
    </span>
  );
}
