// What a site answered Arroxy's latest requests, the newest first, in a
// download's In line tab: what led to a site that holds it.
import { CircleAlert, FileX, type LucideIcon } from "lucide-react";
import { memo, useId } from "react";
import { formatTime } from "@arroxy/client/format";
import { Button } from "@/components/ui/button";
import { doorIcon, doorText } from "@/screens/queue/SiteLimits";
import { useWords } from "@/i18n";
import { cn } from "@/lib/utils";
import { type SiteAnswer, useNamedTasks, usePages } from "@/store";
import { type DoorTone, doorTone, type Gate } from "@/view/queueSites";

type Answer = SiteAnswer["answer"];

const icons: Partial<Readonly<Record<Answer, LucideIcon>>> = {
  served: doorIcon.open,
  file_refused: FileX,
  error: CircleAlert,
};
/** Why the site itself refused, which has its door's words and colour; none for any other answer. */
const refusalOf = (a: Answer) =>
  a === "slow_down" || a === "blocked" || a === "bot_check" || a === "unclear" ? a : undefined;
const toneOf = (a: SiteAnswer): DoorTone => {
  const why = refusalOf(a.answer);
  return why === undefined
    ? "calm"
    : doorTone({ is: "closed", why, until: String(a.until ?? a.at), named: a.named === true });
};

type RowProps = { readonly a: SiteAnswer; readonly name: string | undefined };
// An answer never changes once given, so one read again is not drawn again.
const same = (was: RowProps, now: RowProps) =>
  was.a.ref.id === now.a.ref.id && was.name === now.name;
const Row = memo(function Row({ a, name }: RowProps) {
  const { t, lang } = useWords();
  const Icon = icons[a.answer] ?? doorIcon.closed;
  const time = (iso: string) => formatTime(lang, iso, Date.now());
  const why = refusalOf(a.answer);
  const says =
    why !== undefined
      ? t(`queue.line.door.${why}`)
      : a.answer === "served" || a.answer === "file_refused"
        ? t(`details.line.answers.${a.answer}`)
        : t("details.line.answers.error");
  return (
    <li className="flex gap-2 py-1.5">
      <Icon className={cn("mt-0.5 size-4 shrink-0", doorText[toneOf(a)])} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span>{says}</span>
          <time className="text-xs text-muted-foreground tabular-nums" dateTime={a.at}>
            {time(a.at)}
          </time>
        </p>
        {/* The download's name goes under what was asked for it where both don't fit. */}
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>
            {t("details.line.answers.asked", {
              // `search` is a kind of list too, which this isn't.
              kind: a.kind === "search" ? "name_search" : (a.kind ?? "none"),
              account: a.account === "anonymous" ? "out" : "in",
              proxy: a.route === "proxy" ? "yes" : "no",
            })}
          </span>
          {name === undefined ? null : <bdi className="max-w-full min-w-0 truncate">{name}</bdi>}
        </p>
        {a.until === undefined ? null : (
          <p className="text-xs">
            {t("details.line.answers.next", {
              time: time(a.until),
              named: a.named === true ? "yes" : "no",
            })}
          </p>
        )}
      </div>
    </li>
  );
}, same);

/**
 * The answers of `gate`'s site, a page at a time. Nothing watches them: they
 * are read as this shows and again as the gate changes, as it does when a request ends.
 */
export function SiteAnswers({ gate }: { gate: Gate }) {
  const { t } = useWords();
  const heading = useId();
  const pages = usePages<SiteAnswer>({ _tag: "site_answer", where: { site: gate.ref.site } }, gate);
  const { tasks } = useNamedTasks({ ids: pages?.records.flatMap((a) => a.task ?? []) ?? [] });
  const names = new Map<string, string>(tasks.map((k) => [k.ref.id, k.name]));
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-1 border-t pt-3">
      <h4 id={heading} className="text-sm font-medium">
        {t("details.line.answers.heading")}
      </h4>
      {pages === undefined ? null : pages === null || pages.records.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(pages === null ? "details.line.answers.unread" : "details.line.answers.none")}
        </p>
      ) : (
        <>
          <ul className="flex flex-col divide-y text-sm">
            {pages.records.map((a) => (
              <Row key={a.ref.id} a={a} name={a.task && names.get(a.task)} />
            ))}
          </ul>
          {pages.more === undefined ? null : (
            <Button
              size="sm"
              variant="outline"
              className="self-start pointer-coarse:h-9"
              onClick={pages.more}
            >
              {t("queue.line.showMore")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
