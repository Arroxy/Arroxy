// A PDF that lies beside a lesson, read in the side pane in the place of the details it
// was opened from: our own tools over the pages that pdf.js draws (engine.ts).  A video
// that plays goes on meanwhile as it does for any details left (screens/playing).
import {
  ChevronDown,
  ChevronUp,
  LockKeyhole,
  MoveHorizontal,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { ActionIcon } from "@/components/action-icon";
import { CodedText } from "@/components/coded";
import { Hinted } from "@/components/hint";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useCommand } from "@/commands/dispatch";
import { useText } from "@/i18n";
import { type Action, type BesideFile, type UnsavedLines, useStoreNow } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { listChoice } from "@/view/listChoices";
import type { Found, OpenPdf, ReadPart } from "./engine";

// The page each document was left at, kept on this device; none for its first.
const pages = listChoice("arroxy.pdf.page", (v): v is number => Number.isInteger(v));
const placeOf = (f: BesideFile) => ({ site: "document", id: f.ref.id });

type Stage =
  | { readonly is: "opening" | "shown" | "broken" | "failed" }
  | {
      readonly is: "locked";
      readonly give: (password: string) => void;
      readonly wrong: boolean;
    }
  | { readonly is: "refused"; readonly why: UnsavedLines };

/** How long it may be lost again after it was opened anew before that is said, in ms. */
const SOON_MS = 10_000;

export function PdfPane({
  file,
  onBack,
  onClose,
}: {
  file: BesideFile;
  /** To the details it was opened from, which Escape does too. */
  onBack: () => void;
  onClose: () => void;
}) {
  const x = useText();
  const now = useStoreNow();
  const container = useRef<HTMLDivElement>(null);
  const pdf = useRef<OpenPdf>(undefined);
  const [stage, setStage] = useState<Stage>({ is: "opening" });
  const [tries, setTries] = useState(0);
  const [page, setPage] = useState(() => pages.of(placeOf(file)) ?? 1);
  const [count, setCount] = useState(0);
  const [fits, setFits] = useState(true);
  const [finds, setFinds] = useState(false);
  const [found, setFound] = useState<Found>();
  const at = useRef(page);
  const lostAt = useRef(-Infinity);

  useEffect(() => {
    const off = new AbortController();
    const live = () => !off.signal.aborted;
    const ref = file.ref;
    setStage({ is: "opening" });
    const open = async () => {
      const [{ openPdf }, given] = await Promise.all([import("./engine"), now().showDocument(ref)]);
      if (!live()) return;
      if ("refused" in given) return setStage({ is: "refused", why: given.refused });
      const read: ReadPart = async (from, to) => {
        const r = await fetch(given.url, {
          headers: { range: `bytes=${from}-${to - 1}` },
          signal: off.signal,
        });
        const bytes = r.status === 206 ? new Uint8Array(await r.arrayBuffer()) : undefined;
        if (bytes?.length !== to - from) throw new Error(`The core gave no part: ${r.status}`);
        return bytes;
      };
      pdf.current = openPdf({
        container: container.current!,
        size: given.size,
        read,
        page: at.current,
        pageName: (n) => x.t("library.pdf.pageName", { page: n }),
        on: {
          opened: (n) => {
            setCount(n);
            setStage({ is: "shown" });
          },
          page: (n) => {
            at.current = n;
            setPage(n);
          },
          fits: setFits,
          found: setFound,
          locked: (give, wrong) => setStage({ is: "locked", give, wrong }),
          broken: () => setStage({ is: "broken" }),
          // Its address ends with this window's session, as after a sleep, and as the file
          // changes: asked for once more, it goes on at the same page, or the core says why not.
          lost: () => {
            const again = performance.now() - lostAt.current < SOON_MS;
            lostAt.current = performance.now();
            if (again) setStage({ is: "failed" });
            else setTries((n) => n + 1);
          },
        },
      });
    };
    open().catch(() => live() && setStage({ is: "failed" }));
    return () => {
      off.abort();
      pdf.current?.close();
      pdf.current = undefined;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- by the file, and each try
  }, [file.ref.id, tries]);
  useEffect(() => {
    const ref = file.ref;
    return () => {
      pages.keep(placeOf(file), at.current > 1 ? at.current : undefined);
      now()
        .hideDocument(ref)
        .catch(() => {});
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as it is left
  }, [file.ref.id]);
  // The window may close with it open.
  useEffect(() => {
    const later = setTimeout(() => pages.keep(placeOf(file), page > 1 ? page : undefined), 500);
    return () => clearTimeout(later);
  }, [file, page]);

  const shown = stage.is === "shown";
  // The keys that scroll go to the pages from the start.
  useEffect(() => {
    if (shown) container.current?.focus({ preventScroll: true });
  }, [shown]);
  useCommand("find", () => setFinds(true), {
    enabled: () =>
      shown && !!container.current?.closest("[data-pane]")?.contains(document.activeElement),
  });
  const toPages = () => container.current?.focus({ preventScroll: true });
  const closeFind = () => {
    setFinds(false);
    setFound(undefined);
    pdf.current?.find("");
    toPages();
  };

  return (
    <Pane
      title={<bdi>{file.name}</bdi>}
      closeLabel={x.t("library.pdf.close")}
      onClose={onClose}
      onEscape={() => (finds ? closeFind() : onBack())}
      backTo={{ label: x.t("library.pdf.details"), onClick: onBack }}
      extra={<Elsewhere file={file} />}
    >
      <div className="@container/pdf flex h-full flex-col">
        <div
          role="toolbar"
          aria-label={x.t("library.pdf.tools")}
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5"
        >
          <PageField
            key={page}
            page={page}
            count={count}
            disabled={!shown}
            onGo={(n) => pdf.current?.goTo(n)}
            onLeave={toPages}
          />
          <div className="flex items-center gap-0.5">
            <Tool
              name={x.t("library.pdf.smaller")}
              disabled={!shown}
              onClick={() => pdf.current?.smaller()}
            >
              <ZoomOut aria-hidden />
            </Tool>
            <Tool
              name={x.t("library.pdf.larger")}
              disabled={!shown}
              onClick={() => pdf.current?.larger()}
            >
              <ZoomIn aria-hidden />
            </Tool>
            <Tool
              name={x.t("library.pdf.fit")}
              disabled={!shown}
              pressed={fits}
              onClick={() => pdf.current?.fit()}
            >
              <MoveHorizontal aria-hidden />
            </Tool>
          </div>
          <Tool
            name={x.t("library.pdf.find")}
            className="ms-auto"
            disabled={!shown}
            pressed={finds}
            onClick={() => (finds ? closeFind() : setFinds(true))}
          >
            <Search aria-hidden />
          </Tool>
        </div>
        {finds && shown ? (
          <Finds
            found={found}
            onFind={(words, before) => {
              if (words === "") setFound(undefined);
              pdf.current?.find(words, before);
            }}
            onClose={closeFind}
          />
        ) : null}
        <div data-ground="stage" className="relative min-h-0 flex-1 bg-muted">
          <div
            ref={container}
            role="region"
            aria-label={file.name}
            tabIndex={0}
            className="absolute inset-0 overflow-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
          >
            <div className="pdfViewer" />
          </div>
          {shown ? null : (
            <div className="absolute inset-0 grid place-items-center bg-muted p-6">
              <Says
                stage={stage}
                file={file}
                onAgain={() => setTries((n) => n + 1)}
                onBack={onBack}
              />
            </div>
          )}
        </div>
      </div>
    </Pane>
  );
}

function Tool({
  name,
  pressed,
  disabled = false,
  className,
  onClick,
  children,
}: {
  name: string;
  /** Of one that stays on. */
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Hinted
      hint={name}
      render={
        <Button
          size="icon-sm"
          variant={pressed ? "secondary" : "ghost"}
          aria-label={name}
          aria-pressed={pressed}
          disabled={disabled}
          className={className ?? ""}
          onClick={onClick}
        />
      }
    >
      {children}
    </Hinted>
  );
}

/** The page in view, which a number typed in its place goes to. Keyed by the page, so what was typed gives way as it moves. */
function PageField({
  page,
  count,
  disabled,
  onGo,
  onLeave,
}: {
  page: number;
  count: number;
  disabled: boolean;
  onGo: (page: number) => void;
  /** Puts the keys back on the pages. */
  onLeave: () => void;
}) {
  const x = useText();
  const [typed, setTyped] = useState(String(page));
  const dropped = useRef(false);
  const go = () => {
    if (dropped.current) return void (dropped.current = false);
    const n = Math.round(Number(typed));
    if (typed.trim() === "" || !Number.isFinite(n)) return setTyped(String(page));
    const to = Math.min(Math.max(n, 1), count);
    setTyped(String(to));
    if (to !== page) onGo(to);
  };
  return (
    <div className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
      <Input
        value={typed}
        inputMode="numeric"
        disabled={disabled}
        aria-label={x.t("library.pdf.page")}
        className="h-7 w-13 px-1.5 text-center"
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={go}
        onKeyDown={(e) => {
          if (e.key === "Enter") onLeave();
          if (e.key !== "Escape") return;
          dropped.current = true;
          setTyped(String(page));
          onLeave();
        }}
      />
      {count === 0 ? null : <span>{x.t("library.pdf.ofPages", { count })}</span>}
    </div>
  );
}

function Finds({
  found,
  onFind,
  onClose,
}: {
  found: Found | undefined;
  onFind: (words: string, before?: boolean) => void;
  onClose: () => void;
}) {
  const x = useText();
  const [words, setWords] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  useCommand("find", () => field.current?.select(), {
    enabled: () => !!field.current?.closest("[data-pane]")?.contains(document.activeElement),
  });
  useEffect(() => {
    const later = setTimeout(() => onFind(words.trim()), 250);
    return () => clearTimeout(later);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a moment after typing stops
  }, [words]);
  const some = (found?.count ?? 0) > 0;
  return (
    <div role="search" className="flex shrink-0 items-center gap-1 border-b px-3 py-1.5">
      <Input
        ref={field}
        value={words}
        aria-label={x.t("library.pdf.find")}
        placeholder={x.t("library.pdf.find")}
        className="h-7 min-w-0 flex-1"
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && words.trim() !== "") onFind(words.trim(), e.shiftKey);
          if (e.key === "Escape") onClose();
        }}
      />
      <span role="status" className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums">
        {words.trim() === "" || found === undefined
          ? null
          : some
            ? x.t("library.pdf.found", { at: found.at, count: found.count })
            : found.looking
              ? x.t("library.pdf.looking")
              : x.t("library.pdf.notFound")}
      </span>
      <Tool
        name={x.t("library.pdf.before")}
        disabled={!some}
        onClick={() => onFind(words.trim(), true)}
      >
        <ChevronUp aria-hidden />
      </Tool>
      <Tool name={x.t("library.pdf.next")} disabled={!some} onClick={() => onFind(words.trim())}>
        <ChevronDown aria-hidden />
      </Tool>
      <Tool name={x.t("library.pdf.closeFind")} onClick={onClose}>
        <X aria-hidden />
      </Tool>
    </div>
  );
}

/** Opening it in the system's own app, and its folder; `words`, as buttons that say so. */
function Elsewhere({ file, words = false }: { file: BesideFile; words?: boolean }) {
  const act = useAct();
  const label = useActionText();
  const offered = (file.actions as ReadonlyArray<Action>).filter((a) =>
    ["open_file", "show_folder"].includes(a.code),
  );
  const x = useText();
  const nameOf = (a: Action) => (a.code === "open_file" ? x.t("library.pdf.elsewhere") : label(a));
  return offered.map((a) =>
    words ? (
      <Button key={a.code} size="sm" variant="outline" onClick={() => void act(a)}>
        <ActionIcon code={a.code} />
        {nameOf(a)}
      </Button>
    ) : (
      <Tool key={a.code} name={nameOf(a)} onClick={() => void act(a)}>
        <ActionIcon code={a.code} />
      </Tool>
    ),
  );
}

/** What stands in the pages' place until they show, or instead of them. */
function Says({
  stage,
  file,
  onAgain,
  onBack,
}: {
  stage: Exclude<Stage, { is: "shown" }>;
  file: BesideFile;
  onAgain: () => void;
  onBack: () => void;
}) {
  const x = useText();
  if (stage.is === "opening")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden role={undefined} />
        {x.t("library.pdf.opening")}
      </p>
    );
  if (stage.is === "locked") return <Password stage={stage} file={file} onBack={onBack} />;
  return (
    <div className="flex max-w-sm flex-col items-center gap-3 text-center text-sm">
      <p role="alert" className="font-medium">
        {stage.is === "refused" && stage.why.length > 0
          ? stage.why.map((k, i) => (
              <Fragment key={i}>
                {i > 0 ? " " : null}
                <CodedText kind={k.kind} c={k} />
              </Fragment>
            ))
          : x.t(stage.is === "broken" ? "library.pdf.broken" : "library.pdf.failed")}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {stage.is === "broken" ? null : (
          <Button size="sm" onClick={onAgain}>
            {x.t("library.pdf.again")}
          </Button>
        )}
        <Elsewhere file={file} words />
      </div>
    </div>
  );
}

function Password({
  stage: { give, wrong },
  file,
  onBack,
}: {
  stage: Extract<Stage, { is: "locked" }>;
  file: BesideFile;
  onBack: () => void;
}) {
  const x = useText();
  const [typed, setTyped] = useState("");
  const [sent, setSent] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // Asked for anew with each password that wasn't it.
  useEffect(() => {
    setSent(false);
    setTyped("");
    field.current?.focus();
  }, [give]);
  return (
    <form
      className="flex w-full max-w-xs flex-col items-stretch gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed === "" || sent) return;
        setSent(true);
        give(typed);
      }}
    >
      <p className="flex items-center gap-2 font-medium">
        <LockKeyhole className="size-4 shrink-0" aria-hidden />
        {x.t("library.pdf.locked")}
      </p>
      <Input
        ref={field}
        type="password"
        autoComplete="off"
        value={typed}
        aria-label={x.t("library.pdf.password")}
        placeholder={x.t("library.pdf.password")}
        aria-invalid={wrong && typed === "" ? true : undefined}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onBack();
        }}
      />
      {wrong && !sent ? (
        <p role="alert" className="text-destructive">
          {x.t("library.pdf.wrongPassword")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={typed === "" || sent}>
          {x.t("library.pdf.unlock")}
        </Button>
        <Elsewhere file={file} words />
      </div>
    </form>
  );
}
