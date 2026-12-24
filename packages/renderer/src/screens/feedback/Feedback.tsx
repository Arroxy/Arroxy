// The feedback form: a report to Arroxy's maintainers, written in the
// side pane beside whatever the person is doing and sent by the core to its
// own address, so it needs no account.  What is sent is what the core shows:
// the person's words, the app and machine line, and, only when ticked, the
// diagnostics text, whose exact text the pane offers to show; and, only on
// the person's answer after Send, the links of its downloads.  The draft and
// the send live in the form `useFeedbackForm` makes, which the window keeps
// while the pane is closed or another screen shows, so nothing written or in
// flight is lost.
//
// A report may carry up to the core's limit of screenshots: a capture
// of the app window as it was before the form opened (taken by `App` as the
// form opens, kept only while it shows), a picked file, a paste or a drop.
// Each is drawn again as WebP in the window (image.ts) and the original
// bytes go nowhere.

import { type DragEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Camera,
  CircleAlert,
  CircleCheck,
  Copy,
  Eye,
  ImagePlus,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { systemName } from "@arroxy/client/names";
import { fillSlots } from "@arroxy/client/slots";
import { Hinted } from "@/components/hint";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useText } from "@/i18n";
import { bridge } from "@/live/bridge";
import { Retry } from "@/screens/upgrade/Retry";
import { type Coded, type FeedbackRead, type Task, useStore } from "@/store";
import { CodedText, OneLine } from "@/components/coded";
import { titleOf } from "@/view/task";
import { toBase64, toWebp } from "./image";

// The contract's limit on a message, in characters.
const LONGEST = 5000;
// From this many characters on, the form says how many are left.
const NEAR = 4500;

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "absent" }
  | { readonly _tag: "failed" }
  // `task`: the download the record was read about, where the core still has it.
  | { readonly _tag: "ready"; readonly record: FeedbackRead; readonly task?: Task };

type Offered = NonNullable<FeedbackRead["links"]>[number];

type Phase =
  | { readonly _tag: "writing" }
  | { readonly _tag: "sending" }
  // `without`: the notice that some screenshots weren't stored, if it came.
  | { readonly _tag: "sent"; readonly report: string; readonly without?: Coded }
  // `why`: the core's skip, when it gave one; `changed`: the core no longer
  // has the record the person was shown, so it read another.
  | { readonly _tag: "not_sent"; readonly why?: Coded; readonly changed?: true };

/** A screenshot attached to the draft: its WebP and an address for its thumbnail. */
interface Shot {
  readonly id: number;
  readonly blob: Blob;
  readonly url: string;
  /** It is the window's capture, which can be taken once at a time. */
  readonly window: boolean;
}

/** The form's draft, what the core shows for it, and its send. */
export function useFeedbackForm() {
  const s = useStore();
  const [message, setMessage] = useState("");
  const blank = useRef(true);
  blank.current = message.trim() === "";
  // The download the draft is about, by its task's id, and the one the
  // record shown was read for: while they differ, nothing is sent.
  const [about, setAbout] = useState<string | undefined>();
  const named = useRef(about);
  named.current = about;
  const [readFor, setReadFor] = useState<string | undefined>();
  const reads = useRef(0);
  // While a report goes, the download asked for next waits here: the words
  // on their way are about the one before.
  const busy = useRef(false);
  const next = useRef<string | undefined>(undefined);
  const [contact, setContactText] = useState("");
  // The contact the person wrote or cleared stands over the one the core
  // remembers, until a report goes with it.
  const contactTouched = useRef(false);
  const setContact = (text: string) => {
    contactTouched.current = true;
    setContactText(text);
  };
  const [diagnostics, setDiagnostics] = useState(true);
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [phase, setPhase] = useState<Phase>({ _tag: "writing" });
  const [shots, setShots] = useState<ReadonlyArray<Shot>>([]);
  const shotsRef = useRef(shots);
  // Pictures being drawn as WebP, which already hold their place.
  const reserved = useRef(0);
  const nextId = useRef(0);
  const [encoding, setEncoding] = useState(0);
  const [note, setNote] = useState<"over" | "failed" | undefined>();
  // The window as it was before the form opened, until the form closes.
  const [held, setHeld] = useState<Blob | undefined>();
  const commit = (list: ReadonlyArray<Shot>) => {
    shotsRef.current = list;
    setShots(list);
  };
  // A picture still being drawn when the draft it was for is gone, or when
  // the window capture it came from was dropped, lands nowhere: these count
  // each of those, and a picture compares the count it began under.
  const draftEpoch = useRef(0);
  const windowEpoch = useRef(0);
  const clearShots = () => {
    draftEpoch.current++;
    for (const shot of shotsRef.current) URL.revokeObjectURL(shot.url);
    commit([]);
  };
  // Attaches pictures, each re-encoded, up to the core's limit.
  const add = async (sources: ReadonlyArray<Blob>, fromWindow = false) => {
    if (loaded._tag !== "ready") return;
    const { count, bytes, side } = loaded.record.images;
    const pictures = sources.filter((f) => f.type.startsWith("image/"));
    if (pictures.length === 0) return;
    const room = Math.max(0, count - shotsRef.current.length - reserved.current);
    const began = { draft: draftEpoch.current, window: windowEpoch.current };
    const taken = pictures.slice(0, room);
    setNote(taken.length < pictures.length ? "over" : undefined);
    reserved.current += taken.length;
    setEncoding(reserved.current);
    // Encoded side by side, attached in the order picked: a picture waits
    // for the ones before it, so a small one that is ready first never
    // numbers ahead of a large one picked before it.
    const done: Array<Blob | null | undefined> = taken.map(() => undefined);
    let attached = 0;
    const attachReady = () => {
      while (attached < done.length && done[attached] !== undefined) {
        const blob = done[attached++];
        if (
          blob === null ||
          blob === undefined ||
          began.draft !== draftEpoch.current ||
          (fromWindow && began.window !== windowEpoch.current)
        )
          continue;
        commit([
          ...shotsRef.current,
          { id: nextId.current++, blob, url: URL.createObjectURL(blob), window: fromWindow },
        ]);
      }
    };
    await Promise.all(
      taken.map(async (source, i) => {
        try {
          done[i] = await toWebp(source, bytes, side);
        } catch {
          done[i] = null;
          setNote("failed");
        } finally {
          attachReady();
          reserved.current--;
          setEncoding(reserved.current);
        }
      }),
    );
  };
  const remove = (id: number) => {
    const gone = shotsRef.current.find((shot) => shot.id === id);
    if (gone !== undefined) URL.revokeObjectURL(gone.url);
    setNote(undefined);
    commit(shotsRef.current.filter((shot) => shot.id !== id));
  };

  // Reads what a report would carry now; the core's revision of it is what
  // every send names.  The form opens with the contact the core remembers
  // from the last report, unless the person has changed it since.
  // The store's identity changes with every record it holds, so a read that
  // followed it asked again at each change; the form asks when it opens, when
  // the language changes, on Try again, and when a send finds the report
  // changed since it was read.
  const refresh = useCallback(() => {
    // The last read asked for is the one shown, whichever answers first.
    const mine = ++reads.current;
    return Promise.all([
      s.feedback(about),
      // Only its card needs the task, so a report goes without one.
      about === undefined ? undefined : s.getTask(about).catch(() => undefined),
    ]).then(
      ([record, task]) => {
        if (mine !== reads.current) return;
        if (record !== undefined && !contactTouched.current) setContactText(record.contact ?? "");
        setReadFor(about);
        setLoaded(
          record === undefined
            ? { _tag: "absent" }
            : { _tag: "ready", record, ...(task === undefined ? {} : { task }) },
        );
      },
      () => {
        if (mine === reads.current) setLoaded({ _tag: "failed" });
      },
    );
    // Every snapshot of the store reads through the window's one connection.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a read needs no newer snapshot
  }, [about]);
  const [tries, setTries] = useState(0);
  // The form opening: a failure shown from before gives way to the new read.
  const open = useCallback(() => {
    setTries(0);
    setLoaded((l) => (l._tag === "ready" ? l : { _tag: "loading" }));
    refresh();
  }, [refresh]);
  const retry = () => {
    setLoaded({ _tag: "loading" });
    setTries((n) => n + 1);
    refresh();
  };

  // Send asked for with links to offer: the question shows in the form's
  // place until it is answered or the person goes back.
  const [asking, setAsking] = useState(false);
  // The downloads, by task id, whose links the person took out: they stay
  // out when a send fails or the pane closes, until the report has gone or is
  // about another download.
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const ask = () => {
    const offered = loaded._tag === "ready" ? (loaded.record.links ?? []) : [];
    if (offered.length === 0) return send([]);
    setPhase({ _tag: "writing" });
    setAsking(true);
  };
  const send = (links: ReadonlyArray<Offered["task"]>) => {
    if (loaded._tag !== "ready" || readFor !== about || phase._tag === "sending") return;
    // The record's send, as the core composed it, with the form's values in its slots.
    const code = links.length === 0 ? "send_report" : "send_report_with_links";
    const action = loaded.record.actions.find((a) => a.code === code);
    if (action === undefined) return setPhase({ _tag: "not_sent" });
    setPhase({ _tag: "sending" });
    busy.current = true;
    next.current = undefined;
    Promise.all(shotsRef.current.map((shot) => toBase64(shot.blob)))
      .then((images) => {
        const filled = fillSlots(
          action as never,
          { message, contact: contact.trim(), diagnostics, images, links },
          (p) => p,
        );
        if (!("fills" in filled)) throw new Error("The feedback send's slots can't be filled");
        return s.send(action, filled.fills);
      })
      .then(
        (r) => {
          const result = r?.results[0];
          const sent = result?.notices.find((n) => n.code === "feedback_sent");
          if (result?.outcome === "sent" && sent !== undefined) {
            const without = result.notices.find((n) => n.code === "feedback_sent_without_images");
            setMessage("");
            setLeftOut(new Set());
            setAbout(next.current);
            contactTouched.current = false;
            clearShots();
            setNote(undefined);
            setPhase({
              _tag: "sent",
              report: String(sent.params?.["report"] ?? ""),
              ...(without === undefined ? {} : { without }),
            });
            return;
          }
          const why = result?.skipped[0];
          if (why?.code === "changed_since") {
            // Said once the record shown is the new one, which Try again names.
            return refresh().then(() => setPhase({ _tag: "not_sent", changed: true }));
          }
          setPhase(why === undefined ? { _tag: "not_sent" } : { _tag: "not_sent", why });
        },
        () => setPhase({ _tag: "not_sent" }),
      )
      .finally(() => {
        busy.current = false;
        // Sent or not, what follows is said in the form's place.
        setAsking(false);
      });
  };

  return {
    message,
    setMessage,
    contact,
    setContact,
    diagnostics,
    setDiagnostics,
    loaded,
    refresh,
    open,
    retry,
    tries,
    phase,
    /** Sends the report, once the person has said whether its downloads' links go, where it has any. */
    ask,
    asking,
    leftOut,
    leaveOut: (task: string) => setLeftOut((out) => new Set([...out, task])),
    putBack: () => setLeftOut(new Set()),
    send,
    back: () => setAsking(false),
    about,
    /** The record shown is being read again for another download, so nothing can be sent yet. */
    reading: readFor !== about,
    /**
     * The form opening about the download `task`, or about none: a draft
     * already written keeps the download it is about until another is named,
     * and one on its way until it is sent.
     */
    aim: useCallback((task: string | undefined) => {
      if (busy.current) {
        next.current = task ?? next.current;
        return;
      }
      if (task === undefined && !blank.current) return;
      setAbout(task);
      if (task !== named.current) setLeftOut(new Set());
      // A question about the links was about another report's.
      setAsking(false);
      if (task !== undefined) setPhase({ _tag: "writing" });
    }, []),
    /** The report isn't about the download after all. */
    notAbout: () => {
      setAbout(undefined);
      setLeftOut(new Set());
    },
    shots,
    encoding,
    note,
    add,
    remove,
    /** The window as it was before the form opened, or none; dropped when the form closes. */
    hold: useCallback((png: Uint8Array | undefined) => {
      setHeld(png === undefined ? undefined : new Blob([png.slice()], { type: "image/png" }));
      if (png !== undefined) return;
      // Closed unsent: the window's picture goes from the draft too, the
      // other pictures and the words stay.
      windowEpoch.current++;
      const gone = shotsRef.current.filter((shot) => shot.window);
      if (gone.length === 0) return;
      for (const shot of gone) URL.revokeObjectURL(shot.url);
      shotsRef.current = shotsRef.current.filter((shot) => !shot.window);
      setShots(shotsRef.current);
    }, []),
    /** Attaches the held capture of the window. */
    take: () => (held === undefined ? undefined : add([held], true)),
    canTake: held !== undefined,
    /** Back to a blank page after a sent report. */
    again: () => setPhase({ _tag: "writing" }),
  };
}
export type FeedbackForm = ReturnType<typeof useFeedbackForm>;

export function Feedback({ form, onClose }: { form: FeedbackForm; onClose: () => void }) {
  const x = useText();
  const s = useStore();
  const { loaded, open, retry, tries, phase } = form;
  const [contents, setContents] = useState(false);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const ids = useId();
  // Back from the question to the message, by Back or a send that failed: its
  // buttons went, and focus with them.
  const asked = useRef(false);
  const writing = phase._tag !== "sent";
  useEffect(() => {
    if (asked.current && !form.asking && writing) words.current?.focus();
    asked.current = form.asking;
  }, [form.asking, writing]);
  // Read anew each time the pane opens and when the language changes, so what
  // it shows is current.
  useEffect(open, [open, x.lang]);
  // A sent report leaves the form blank for the next time it opens.
  const close = () => {
    if (phase._tag === "sent") form.again();
    onClose();
  };
  const frame = {
    title: x.t(phase._tag === "sent" ? "feedback.sentTitle" : "feedback.title"),
    closeLabel: x.t("feedback.close"),
    onClose: close,
  };

  if (loaded._tag === "loading")
    return (
      <Pane {...frame}>
        <div role="status" className="flex items-center gap-2 p-4 text-sm">
          <Spinner aria-hidden />
          {x.t("feedback.loading")}
        </div>
      </Pane>
    );
  if (loaded._tag !== "ready")
    return (
      <Pane {...frame}>
        <div role="status" className="flex flex-col gap-3 p-4 text-sm">
          <p className="text-muted-foreground">
            {x.t(loaded._tag === "absent" ? "feedback.absent" : "feedback.readFailed")}
          </p>
          {loaded._tag === "absent" ? (
            <a
              className="w-fit rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 underline"
              href={APP_LINKS.feedback}
              target="_blank"
              rel="noopener noreferrer"
            >
              {x.t("feedback.github")}
            </a>
          ) : null}
        </div>
        {loaded._tag === "failed" ? (
          <Retry label={x.t("feedback.readRetry")} again={tries > 0} onRetry={retry} />
        ) : null}
      </Pane>
    );

  const { record } = loaded;
  const sending = phase._tag === "sending";
  const blank = form.message.trim() === "";
  const copy = (report: string) => {
    navigator.clipboard?.writeText(report).then(
      () => s.toast({ key: "feedback.copied" }),
      () => s.toast({ key: "feedback.notCopied" }),
    );
  };
  if (phase._tag === "sent")
    return (
      <Pane {...frame} actions={<Button onClick={close}>{x.t("feedback.close")}</Button>}>
        <div role="status" className="flex flex-col gap-3 p-4 text-sm">
          <p className="flex items-center gap-2">
            <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
            {x.t("feedback.sent")}
          </p>
          <code dir="ltr" className="[overflow-wrap:anywhere]">
            {phase.report}
          </code>
          {phase.without === undefined ? null : (
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {x.code("notice", phase.without)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{x.t("feedback.kept")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => copy(phase.report)}
              aria-label={x.t("feedback.copy")}
            >
              <Copy aria-hidden />
              {x.t("feedback.copyButton")}
            </Button>
            <Button size="sm" variant="outline" onClick={form.again}>
              {x.t("feedback.another")}
            </Button>
          </div>
        </div>
      </Pane>
    );
  if (form.asking && record.links !== undefined)
    return (
      <Pane
        {...frame}
        onEscape={sending ? () => {} : form.back}
        backLabel={x.t("feedback.backToMessage")}
        note={
          <Button size="sm" variant="outline" disabled={sending} onClick={form.back}>
            {x.t("feedback.backToMessage")}
          </Button>
        }
      >
        <AskLinks offered={record.links} sending={sending} form={form} />
      </Pane>
    );
  const left = LONGEST - form.message.length;
  const { count } = record.images;
  const full = form.shots.length + form.encoding >= count;
  const busy = sending;
  const offersCapture = bridge()?.captureWindow !== undefined;
  const imagesOf = (files: FileList | null | undefined) =>
    Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
  // A drop of pictures on the form attaches them; anything else is left to
  // the window.
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <Pane
      {...frame}
      note={
        phase._tag === "not_sent" ? (
          <span
            role="alert"
            className="flex min-w-0 items-start gap-2 text-sm text-destructive [overflow-wrap:anywhere]"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {phase.changed
                ? x.t("feedback.changed")
                : phase.why === undefined
                  ? x.t("feedback.noCore")
                  : x.code("skip", phase.why)}
            </span>
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              variant="link"
              className="h-auto min-h-0 p-0 text-xs font-normal text-inherit underline underline-offset-2"
              aria-expanded={contents}
              onClick={() => setContents(!contents)}
            >
              {x.t(contents ? "feedback.hideContains" : "feedback.contains")}
            </Button>
            {/* The way in old Settings › Feedback offered beside the form: a
                public issue, for whoever has a GitHub account. */}
            <a
              className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 underline underline-offset-2"
              href={`${APP_LINKS.feedback}/new`}
              target="_blank"
              rel="noopener noreferrer"
              title={x.t("feedback.githubHint")}
            >
              {x.t("feedback.github")}
            </a>
          </span>
        )
      }
      actions={
        <Button onClick={form.ask} disabled={blank || sending || form.reading || form.encoding > 0}>
          {sending ? <Spinner aria-hidden /> : null}
          {x.t(
            sending
              ? "feedback.sending"
              : phase._tag === "not_sent"
                ? "feedback.retry"
                : "feedback.send",
          )}
        </Button>
      }
    >
      <div
        className="relative flex flex-col gap-3 p-4"
        onDragOver={(e) => {
          if (!hasFiles(e) || busy) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          if (!busy) void form.add(imagesOf(e.dataTransfer.files));
        }}
      >
        {dragging ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed border-ring bg-muted/60 px-3 py-2 text-sm">
            <Upload className="size-4" aria-hidden />
            {x.t("feedback.shotsDrop")}
          </div>
        ) : null}
        {form.about !== undefined && loaded.task?.ref.id === form.about ? (
          <About
            task={loaded.task}
            disabled={sending}
            onDrop={() => {
              form.notAbout();
              // Its button goes with it.
              words.current?.focus();
            }}
          />
        ) : null}
        <div className="flex flex-col gap-1">
          <Textarea
            ref={words}
            value={form.message}
            maxLength={LONGEST}
            rows={8}
            disabled={sending}
            aria-label={x.t("feedback.message")}
            placeholder={x.t(
              form.about === undefined ? "feedback.placeholder" : "feedback.placeholderAbout",
            )}
            onChange={(e) => form.setMessage(e.target.value)}
            onPaste={(e) => {
              const pictures = imagesOf(e.clipboardData.files);
              if (pictures.length === 0) return;
              e.preventDefault();
              void form.add(pictures);
            }}
            className="min-h-40 resize-y"
          />
          {form.message.length >= NEAR ? (
            <span className="self-end text-xs text-muted-foreground tabular-nums">
              {x.t("feedback.left", { left: x.number(left) })}
            </span>
          ) : null}
        </div>
        <div role="group" aria-label={x.t("feedback.shots")} className="flex flex-col gap-2">
          <div className="text-sm font-medium">{x.t("feedback.shots")}</div>
          {form.shots.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {form.shots.map((shot, i) => (
                <li key={shot.id} className="relative">
                  <img
                    src={shot.url}
                    alt={x.t("feedback.shotAlt", { n: i + 1 })}
                    className="h-20 w-32 rounded-lg border bg-muted object-contain"
                  />
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    className="absolute -top-1.5 -end-1.5 rounded-full"
                    disabled={busy}
                    aria-label={x.t("feedback.shotRemove", { n: i + 1 })}
                    onClick={() => form.remove(shot.id)}
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {offersCapture ? (
              <Hinted
                hint={x.t("feedback.takeShotHint")}
                side="bottom"
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      busy || full || !form.canTake || form.shots.some((shot) => shot.window)
                    }
                    onClick={() => void form.take()}
                  />
                }
              >
                <Camera aria-hidden />
                {x.t("feedback.takeShot")}
              </Hinted>
            ) : null}
            <Hinted
              hint={x.t("feedback.addImageHint")}
              side="bottom"
              render={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || full}
                  onClick={() => picker.current?.click()}
                />
              }
            >
              <ImagePlus aria-hidden />
              {x.t("feedback.addImage")}
            </Hinted>
            <Input
              ref={picker}
              type="file"
              accept="image/*"
              multiple
              hidden
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                void form.add(imagesOf(e.target.files));
                e.target.value = "";
              }}
            />
            {full ? (
              <span
                className="text-xs text-muted-foreground"
                title={x.t("feedback.shotsFullHint", { count })}
              >
                {x.t("feedback.shotsFull", { shots: form.shots.length + form.encoding, count })}
              </span>
            ) : null}
          </div>
          {form.shots.length > 0 ? (
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Eye className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {x.t("feedback.shotsPrivacy")}
            </p>
          ) : null}
          {form.note === undefined ? null : (
            <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {x.t(form.note === "over" ? "feedback.shotsOver" : "feedback.shotFailed", { count })}
            </p>
          )}
        </div>
        <Input
          value={form.contact}
          maxLength={200}
          disabled={sending}
          aria-label={x.t("feedback.contact")}
          placeholder={x.t("feedback.contactPlaceholder")}
          onChange={(e) => form.setContact(e.target.value)}
        />
        <Hinted
          hint={x.t("settings.diagnosticsHint")}
          side="bottom"
          render={<Label row className="w-fit cursor-pointer" />}
        >
          <Checkbox
            checked={form.diagnostics}
            disabled={sending}
            aria-describedby={`${ids}-diagnostics`}
            onCheckedChange={(c) => form.setDiagnostics(c)}
          />
          {x.t("feedback.diagnostics")}
          <span id={`${ids}-diagnostics`} className="sr-only">
            {x.t("settings.diagnosticsHint")}
          </span>
        </Hinted>
        {form.diagnostics ? <Sites sites={record.sites} /> : null}
        {contents ? (
          <div className="flex flex-col gap-3 text-xs">
            <p dir="ltr">
              {x.t("feedback.always", {
                app: record.app,
                os: systemName(record.platform.os),
                release: record.platform.release,
                arch: record.platform.arch,
                language: record.language,
              })}
            </p>
            <p className="text-muted-foreground">
              {x.t(form.diagnostics ? "feedback.diagnosticsSent" : "feedback.diagnosticsNotSent")}
            </p>
            <Recent diagnostics={record.diagnostics} />
            {/* The exact text, as the core would send it. */}
            <Textarea
              readOnly
              dir="ltr"
              value={record.diagnostics}
              aria-label={x.t("feedback.diagnosticsText")}
              aria-readonly
              className="max-h-64 min-h-24 overflow-auto rounded-lg border-transparent bg-muted/40 pb-3 font-mono text-xs"
            />
          </div>
        ) : null}
      </div>
    </Pane>
  );
}

/** The failed download a report is about, which its X takes out. */
function About({
  task: t,
  disabled,
  onDrop,
}: {
  task: Task;
  disabled: boolean;
  onDrop: () => void;
}) {
  const x = useText();
  return (
    <div className="flex items-center gap-2 rounded-lg border py-1.5 ps-3 pe-1.5">
      <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">
          <OneLine>{titleOf(t)}</OneLine>
        </span>
        {t.state._tag === "failed" ? (
          <bdi dir={x.dir} className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <CodedText kind="failure" c={t.state.failure} />
          </bdi>
        ) : null}
      </span>
      <Hinted
        hint={x.t("feedback.notAbout")}
        side="bottom"
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={disabled}
            aria-label={x.t("feedback.notAbout")}
            onClick={onDrop}
          />
        }
      >
        <X aria-hidden />
      </Hinted>
    </div>
  );
}

/** The sites the diagnostics name, all of them, where the person sends. */
function Sites({ sites }: { sites: FeedbackRead["sites"] }) {
  const x = useText();
  if (sites === undefined) return null;
  const names = [
    ...sites.named.map((site) => x.name.site(site)),
    ...(sites.others === true ? [x.t("feedback.anotherSite")] : []),
  ];
  return (
    <p className="ps-6 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      {x.t("feedback.sites", {
        sites: x.lists({ type: "unit" }).format(names),
      })}
    </p>
  );
}

// What the window reads of the diagnostics' own text, so it tells of nothing the text doesn't hold.
interface Row {
  readonly at: string;
  readonly state: string;
  readonly site?: string;
  readonly downloader?: string;
}
const rowsOf = (diagnostics: string): ReadonlyArray<Row> => {
  try {
    return (JSON.parse(diagnostics) as { readonly recent?: ReadonlyArray<Row> }).recent ?? [];
  } catch {
    return [];
  }
};

/** The downloads the diagnostics tell of, readable, above their exact text. */
function Recent({ diagnostics }: { diagnostics: string }) {
  const x = useText();
  const heading = useId();
  const rows = useMemo(() => rowsOf(diagnostics), [diagnostics]);
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p id={heading} className="text-muted-foreground">
        {x.t("feedback.recent")}
      </p>
      <ol aria-labelledby={heading} className="flex flex-col divide-y rounded-lg border">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap gap-x-3 px-3 py-1.5">
            <span className="grow">
              {x.joined([
                r.site === undefined ? x.t("feedback.anotherSite") : x.name.site(r.site),
                ...(r.downloader === undefined ? [] : [x.name.tool(r.downloader)]),
                x.t("feedback.recentState", { state: r.state }),
              ])}
            </span>
            <span className="text-muted-foreground tabular-nums">{x.dateTime(r.at)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Whether the links of a report's downloads go too.  Neither answer is
 * picked beforehand, and both stand at the top, never where Send was, so a
 * double click on Send answers nothing.
 */
function AskLinks({
  offered,
  sending,
  form,
}: {
  offered: ReadonlyArray<Offered>;
  sending: boolean;
  form: FeedbackForm;
}) {
  const x = useText();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const kept = offered.filter((o) => !form.leftOut.has(o.task.id));
  const count = offered.length;
  useEffect(() => heading.current?.focus(), []);
  const leaveOut = (o: Offered) => {
    form.leaveOut(o.task.id);
    // Its button goes with it: focus goes to the next one's, else the question.
    const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
    (buttons[kept.indexOf(o) + 1] ?? heading.current)?.focus();
  };
  return (
    <div className="flex flex-col gap-3 p-4">
      <h3 ref={heading} tabIndex={-1} className="text-sm font-medium outline-none">
        {x.t("feedback.askLinks", { count })}
      </h3>
      <p className="text-sm text-muted-foreground">{x.t("feedback.askLinksWhy", { count })}</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2">
        <Button
          variant="outline"
          disabled={sending || kept.length === 0}
          onClick={() => form.send(kept.map((o) => o.task))}
        >
          {x.t("feedback.sendWithLinks", { count: kept.length })}
        </Button>
        <Button variant="outline" disabled={sending} onClick={() => form.send([])}>
          {x.t("feedback.sendWithoutLinks", { count })}
        </Button>
      </div>
      {sending ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Spinner aria-hidden />
          {x.t("feedback.sending")}
        </p>
      ) : null}
      {kept.length === count ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={sending}
          className="w-fit"
          onClick={() => {
            form.putBack();
            // The button goes once nothing is left out.
            heading.current?.focus();
          }}
        >
          {x.t("feedback.putBack", { count: count - kept.length })}
        </Button>
      )}
      {kept.length === 0 ? null : (
        <ul ref={list} className="flex flex-col divide-y rounded-lg border">
          {kept.map((o) => (
            <li key={o.task.id} className="flex items-center gap-2 py-1.5 ps-3 pe-1.5">
              <span className="min-w-0 flex-1">
                {/* One never looked up is titled by its link. */}
                {o.title === o.link ? null : (
                  <span className="block truncate text-sm">
                    <OneLine>{o.title}</OneLine>
                  </span>
                )}
                {/* Never cut short: what is written here is what goes. */}
                <span
                  dir="ltr"
                  className="block text-xs text-muted-foreground [overflow-wrap:anywhere]"
                >
                  {o.link}
                </span>
              </span>
              <Hinted
                hint={x.t("feedback.leaveOut")}
                side="bottom"
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={sending}
                    aria-label={x.t("feedback.leaveOutNamed", { title: o.title })}
                    onClick={() => leaveOut(o)}
                  />
                }
              >
                <X aria-hidden />
              </Hinted>
            </li>
          ))}
        </ul>
      )}
      {kept.length === 0 ? null : (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {x.t("feedback.linksOnly")}
        </p>
      )}
    </div>
  );
}
