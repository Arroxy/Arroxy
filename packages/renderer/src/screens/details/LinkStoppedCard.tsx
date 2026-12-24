// A file's download whose link stopped working: what is kept, the page the
// link came from, and the field for a new link to the same file, with why the
// last one given changed nothing.
import { useEffect, useId, useRef, useState } from "react";
import { typedLink } from "@arroxy/client/links";
import { CircleAlert, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { type Action, type Task, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { downloadCodes } from "@/view/arroxy";
import { waitOf } from "@/view/task";

/** The hold of a download that waits for a new link (contract hold `link_stopped`), and its actions. */
export type LinkStopped = {
  readonly hold: { readonly code: string; readonly message: string; readonly params?: unknown };
  readonly takes: Action | undefined;
  /** Offered where the last new link's site can't continue the file. */
  readonly startOver?: Action | undefined;
};
const newLinkIn = (actions: ReadonlyArray<Action>) => actions.find((a) => a.code === "new_link");
/** `t`'s wait for a new link; none while it waits for none, or while it is paused. */
export const linkStoppedOf = (t: Task): LinkStopped | undefined => {
  const w = waitOf(t);
  return w?._tag === "held" && w.hold.code === "link_stopped"
    ? {
        hold: w.hold,
        takes: newLinkIn(w.hold.actions),
        startOver: w.hold.actions.find((a) => a.code === "start_over"),
      }
    : undefined;
};
/**
 * What the details' card says of it: that wait, or one paused in it, whose
 * record offers the new link itself.
 */
export const stoppedCardOf = (t: Task): LinkStopped | undefined => {
  const takes = waitOf(t)?._tag === "paused" ? newLinkIn(t.actions) : undefined;
  return linkStoppedOf(t) ?? (takes && { hold: { code: "link_stopped", message: "" }, takes });
};
/**
 * The way to give another link where `t` waits on what the last one given
 * asks for, such as a sign-in, whose card says so.
 */
export const anotherLinkOf = (t: Task): LinkStopped | undefined => {
  const takes = waitOf(t)?._tag === "held" ? newLinkIn(t.actions) : undefined;
  return takes && { hold: { code: "link_stopped", message: "" }, takes };
};
/** A page's address a window may open: a web page's alone. */
export const webPage = (page: unknown): string | undefined =>
  typeof page === "string" && /^https?:\/\//i.test(page) ? page : undefined;

/** What the field for a new link holds and sends. */
export type NewLinkField = {
  readonly link: string;
  readonly setLink: (link: string) => void;
  /** Gives the link to the download whose action `a` is. */
  readonly give: (a: Action) => Promise<void>;
  /** Begins the file again from the refused link, by `a`, the hold's Start over. */
  readonly startOver: (a: Action) => Promise<void>;
  /** Downloads the link as a download of its own. */
  readonly separately: () => Promise<void>;
  /** What was pressed is on its way. */
  readonly busy: boolean;
  /** The field holds the link last given, which a refusal is about. */
  readonly given: boolean;
  /** The refused link was downloaded on its own: nothing is left to say of it. */
  readonly settled: boolean;
};
/** The field's state, held by the details, since the card leaves while a link is checked. */
export function useNewLink(): NewLinkField {
  const s = useStore();
  const act = useAct();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string>();
  const [settled, setSettled] = useState(false);
  const pressed = useRef(false);
  const url = typedLink(link) ?? link.trim();
  const sending = async (send: () => Promise<unknown>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    await send();
    pressed.current = false;
    setBusy(false);
  };
  return {
    link,
    setLink,
    busy,
    given: url !== "" && url === last,
    settled,
    give: (a) =>
      sending(async () => {
        setLast(url);
        setSettled(false);
        const at = a.slots?.find((k) => k.need === "link")?.at;
        if (at !== undefined) await act(a, [{ at, value: url }]);
      }),
    startOver: (a) => sending(() => act(a)),
    separately: () =>
      sending(async () => {
        const plan = await s
          .plan({ of: { _tag: "add", inputs: [{ _tag: "link", url }] } })
          .catch(() => undefined);
        const offered = plan?.planned[0]?.input?.actions ?? [];
        const a = downloadCodes.flatMap((c) => offered.filter((o) => o.code === c))[0];
        const sent = a && (await s.send(a).catch(() => undefined));
        if (!sent?.added?.length) return s.toast({ key: "toast.addUnknown" });
        setLink("");
        setSettled(true);
        s.toast({ key: "add.downloading", values: { count: 1 } });
      }),
  };
}

/** The card. `focus`: each new value brings focus to the field. */
export function LinkStoppedCard({
  stopped,
  status,
  restarts,
  field: { link, setLink, give, startOver, separately, busy, given, settled },
  focus,
}: {
  stopped: LinkStopped;
  /** The task's status line and its bar; without it the card is the field alone, under another. */
  status?: React.ReactNode;
  /** Its site can't start in the middle, so a new link there starts it over. */
  restarts?: boolean;
  field: NewLinkField;
  focus: unknown;
}) {
  const x = useText();
  const label = useActionText();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus !== undefined) input.current?.focus();
  }, [focus]);
  const card = useRef<HTMLDivElement>(null);
  // The link given came back refused: the next one goes in the same field, unless the person has
  // gone elsewhere meanwhile.
  useEffect(() => {
    const now = document.activeElement;
    const here = now === document.body || card.current?.closest("[data-pane]")?.contains(now);
    if (link !== "" && here) input.current?.focus();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the card comes back
  }, []);
  const { size, page, ...params } = (stopped.hold.params ?? {}) as {
    readonly size?: number;
    readonly page?: string;
    readonly refused?: { readonly why: string; readonly size?: number };
  };
  const refused = settled ? undefined : params.refused;
  const from = webPage(page);
  const another = refused?.why === "another_file";
  const cannot = refused?.why === "cannot_continue";
  const typed = link.trim() !== "";
  // Text that is no link is said here, at once: nothing is sent.
  const [noLink, setNoLink] = useState(false);
  const { takes, startOver: over } = stopped;
  return (
    <div ref={card} className="flex flex-col gap-3 text-sm">
      {status === undefined ? null : (
        <div className="flex flex-col gap-2">
          {status}
          <p className="text-muted-foreground">
            {restarts ? x.t("details.link.restarts") : x.holdHelp(stopped.hold)}
          </p>
        </div>
      )}
      {from ? (
        <Button
          variant="outline"
          className="self-start"
          nativeButton={false}
          render={<a href={from} target="_blank" rel="noreferrer" title={from} />}
        >
          <ExternalLink aria-hidden />
          {x.t("details.link.openPage")}
        </Button>
      ) : null}
      {takes ? (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const isLink = typedLink(link.trim()) !== undefined;
            setNoLink(typed && !isLink);
            if (typed && isLink && !busy) void give(takes);
          }}
        >
          <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
            {x.t(from || status === undefined ? "details.link.orPaste" : "details.link.paste")}
          </Label>
          <div className="flex items-center gap-2">
            <Input
              ref={input}
              id={id}
              dir="ltr"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://…"
              value={link}
              onChange={(e) => {
                setNoLink(false);
                setLink(e.target.value);
              }}
              aria-invalid={noLink || undefined}
              aria-describedby={noLink ? `${id}-none` : refused ? `${id}-refused` : undefined}
            />
            <Button
              type="submit"
              variant={typed ? "default" : "outline"}
              disabled={!typed}
              aria-busy={busy}
            >
              {x.t("details.link.continue")}
            </Button>
          </div>
          {noLink ? (
            <p id={`${id}-none`} role="alert" className="text-xs text-destructive">
              {x.code("skip", { code: "ignored_input", message: "" })}
            </p>
          ) : null}
        </form>
      ) : null}
      {refused ? (
        <div
          id={`${id}-refused`}
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3"
        >
          <p className="flex items-center gap-2 font-medium">
            <CircleAlert className="size-4 shrink-0 text-warning" aria-hidden />
            {x.t(
              another
                ? "details.link.another"
                : cannot
                  ? "details.link.cannotContinue"
                  : "details.link.notWorking",
            )}
          </p>
          <p>
            {another &&
            refused.size !== undefined &&
            size !== undefined &&
            // Two sizes that read alike would say that it is the same file.
            x.bytes(refused.size) !== x.bytes(size)
              ? x.t("details.link.sizes", { size: x.bytes(refused.size), yours: x.bytes(size) })
              : x.t(cannot ? "details.link.orStartOver" : "details.link.unchanged")}
          </p>
          {cannot && over ? (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => void startOver(over)}
              aria-busy={busy}
            >
              {label(over)}
            </Button>
          ) : null}
          {another && given ? (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              // The button goes with what it settles.
              onClick={() => void separately().then(() => input.current?.focus())}
              aria-busy={busy}
            >
              {x.t("details.link.separately")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
