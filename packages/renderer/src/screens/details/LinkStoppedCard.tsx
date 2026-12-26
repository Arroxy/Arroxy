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
import { type Action, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { downloadCodes } from "@/view/arroxy";
import type { LinkStopped } from "@/view/linkStopped";
import { unsavedBy, unsavedToast } from "@/view/refused";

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
        try {
          const plan = await s.plan({ of: { _tag: "add", inputs: [{ _tag: "link", url }] } });
          const offered = plan.planned[0]?.input?.actions ?? [];
          const a = downloadCodes.flatMap((c) => offered.filter((o) => o.code === c))[0];
          if (a === undefined) return s.toast({ key: "explore.view.notDownloadable" });
          // The store's own toast says what became of it: added, or why not.
          const sent = await s.send(a);
          if (!sent?.added?.length) return;
          setLink("");
          setSettled(true);
        } catch (e) {
          const why = unsavedBy(e);
          s.toast("lines" in why ? { key: "toast.notAdded", lines: why.lines } : unsavedToast(why));
        }
      }),
  };
}

// The asks to go to the field that brought focus there, so a card drawn again, as after a
// refused link, takes no focus from where the person went meanwhile.
const taken = new WeakSet<object>();

/** The card. `focus`: each new object brings focus to the field once. */
export function LinkStoppedCard({
  stopped,
  status,
  restarts,
  first,
  field: { link, setLink, give, startOver, separately, busy, given, settled },
  focus,
}: {
  stopped: LinkStopped;
  /** The task's status line and its bar; without it the card is the field alone, under another. */
  status?: React.ReactNode;
  /** Its site can't start in the middle, so a new link there starts it over. */
  restarts?: boolean;
  /** Under another card's words, the field is the first way on, not the other. */
  first?: boolean;
  field: NewLinkField;
  focus: object | undefined;
}) {
  const x = useText();
  const label = useActionText();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus === undefined || taken.has(focus)) return;
    taken.add(focus);
    input.current?.focus();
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
  const { takes, startOver: over } = stopped;
  // Another file is offered as Start over only from the download's own link.
  const changed = another && over !== undefined;
  const typed = link.trim() !== "";
  // Text that is no link is said here, at once: nothing is sent.
  const [noLink, setNoLink] = useState(false);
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
            {x.t(
              from || (status === undefined && first !== true)
                ? "details.link.orPaste"
                : "details.link.paste",
            )}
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
              changed
                ? "details.link.changed"
                : another
                  ? "details.link.another"
                  : cannot
                    ? "details.link.cannotContinue"
                    : "details.link.notWorking",
            )}
          </p>
          <p>
            {another &&
            !changed &&
            refused.size !== undefined &&
            size !== undefined &&
            // Two sizes that read alike would say that it is the same file.
            x.bytes(refused.size) !== x.bytes(size)
              ? x.t("details.link.sizes", { size: x.bytes(refused.size), yours: x.bytes(size) })
              : x.t(
                  changed
                    ? "details.link.orStartOverChanged"
                    : cannot
                      ? "details.link.orStartOver"
                      : "details.link.unchanged",
                )}
          </p>
          {over ? (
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
          {another && !changed && given ? (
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
