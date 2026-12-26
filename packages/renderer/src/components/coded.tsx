// What the core sent by code, in the window's words, with each path it names
// shown as a path: on one line in the code font, the home folder as `~`, cut
// in the middle so its file or last folder stays in view, the whole of it in
// its hint on hover and on keyboard focus, cut in the middle there too past a
// few lines (`Hinted`), and a button beside it copies it whole.
// A path wrapped in full fills a pane; clipped at its end, it hides the part
// that tells it apart. A path a screen shows on a line of its own keeps its
// end the same way, its start giving way (`PathEnd`).
import type { ComponentProps } from "react";
import { Copy } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { rtlLetter } from "@/lib/direction";
import { cn } from "@/lib/utils";
import { type Task, useStoreNow } from "@/store";
import { type Status, statusText, titleOf } from "@/view/task";
import { bareWords, valueText } from "@/view/value";
import { pathsIn } from "@arroxy/client/text";
import { type Coded, type CodeKind, usePathWords, useText } from "@/i18n";

// Marks where a path goes in the catalog's words: U+E000, a private-use
// character no catalog holds.
const mark = "\uE000";
/** `c`'s params that hold a path, each as the mark that stands for it in its words. */
const pathMarks = (kind: CodeKind, c: Coded): { readonly [param: string]: string } =>
  Object.fromEntries(Object.keys(pathsIn(kind, c)).map((k) => [k, `${mark}${k}${mark}`]));
/** `words` with the path of `params` each mark stands for as `PathText`. */
const pathed = (words: string, params: unknown) =>
  words
    .split(new RegExp(`${mark}(\\w+)${mark}`))
    // Odd pieces are the names of the params that stood there.
    .map((piece, i) =>
      i % 2 ? <PathText key={i} path={(params as Record<string, string>)[piece]!} /> : piece,
    );

/** A coded line's words, its paths as `PathText`. */
export function CodedText({ kind, c }: { kind: CodeKind; c: Coded }) {
  const x = useText();
  return pathed(x.code(kind, c, pathMarks(kind, c)), c.params);
}

/** A status in `statusText`'s words where it may wrap, the paths its reason names as `PathText`. */
export function StatusWords({ s }: { s: Status }) {
  const x = useText();
  const code = (kind: CodeKind, c: Coded) => x.code(kind, c, pathMarks(kind, c));
  return pathed(statusText({ ...x, code }, s, "relative"), s.coded?.params);
}

/**
 * A folder choice naming a place, on one line: its words and the folders
 * under it as typed, cut at the end; the folder the core has for the place
 * (`valueText`) is in its hint on hover and on keyboard focus, where the
 * row has no room for it.
 */
export function PlaceText({ place }: { place: string }) {
  const x = useText();
  const short = valueText(bareWords(x), "folder", place);
  const { placeFolder, ownPath } = x.name;
  const full = valueText({ ...x, name: { placeFolder, homeShort: ownPath } }, "folder", place);
  return (
    <Hinted
      hint={full}
      render={
        <bdi
          tabIndex={0}
          className="min-w-0 truncate rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      }
    >
      {short}
    </Hinted>
  );
}

/**
 * A status line on one line, in `statusText`'s words, each path its reason
 * names cut in its middle: its folders give way first, so the words before
 * it and its last name stay in view; then its last name, down to its first
 * few letters; then the words. It has no hint or copy of its own: its
 * row's hint holds the line whole.
 */
export function StatusLine({
  s,
  ended = "relative",
  className,
  ...rest
}: { s: Status; ended?: "relative" | "timeOfDay" | "dateTime" | "day" } & Omit<
  ComponentProps<"span">,
  "children"
>) {
  const x = useText();
  const params = (s.coded?.params ?? {}) as Record<string, unknown>;
  const words = statusText(
    {
      ...x,
      code: (kind: CodeKind, c: Coded) => x.code(kind, c, pathMarks(kind, c)),
      ...(ended === "day" ? { dateTime: x.day } : {}),
    },
    s,
    ended === "day" ? "dateTime" : ended,
  );
  // Odd pieces are the names of the params that stood there.
  const pieces = words.split(new RegExp(`${mark}(\\w+)${mark}`));
  return (
    <span className={cn("flex min-w-0 items-baseline overflow-hidden", className)} {...rest}>
      {pieces.flatMap((piece, i) => {
        if (i % 2 === 0)
          return piece
            ? [
                <span key={i} className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">
                  {piece}
                </span>,
              ]
            : [];
        const { folders, name } = pathCut(x.name.homeShort(params[piece] as string));
        const parts = [
          folders ? (
            <span
              key={`${i}:folders`}
              dir="ltr"
              // From nothing up to its whole width, it takes the room the
              // rest leaves: a shrink weighted against a long path's width
              // still cut the words beside it.
              className="max-w-max min-w-[calc(3ch+1px)] grow basis-0 truncate font-mono text-xs"
            >
              {folders}
            </span>
          ) : null,
          // Then its last name gives way, down to its first few letters,
          // before the words that say what went wrong do.
          <span
            key={`${i}:name`}
            dir="ltr"
            className="min-w-[calc-size(max-content,min(size,8ch))] shrink-[100] truncate font-mono text-xs"
          >
            {name}
          </span>,
        ];
        // The line lays its parts out in the language's direction; a path reads left to right.
        return x.dir === "rtl" ? parts.reverse() : parts;
      })}
    </span>
  );
}

/**
 * A path split where `PathText` cuts it: its folders, which give way
 * first, and its last name; a path ending in a separator keeps its last
 * folder as its name.
 */
export const pathCut = (path: string) => {
  const body = path.replace(/[\\/]+$/, "");
  const at = body ? Math.max(body.lastIndexOf("/"), body.lastIndexOf("\\")) + 1 : 0;
  return { folders: path.slice(0, at), name: path.slice(at) };
};

// What says which drive, share or home a path is on, which a shorter path never drops.
const driveOf = (path: string) =>
  /^(?:\\\\[^\\]+\\[^\\]+\\|[a-z]:\\|~[\\/]|\/(?:Volumes|mnt)\/[^/]+\/|\/(?:run\/)?media\/[^/]+\/[^/]+\/|\/)/i.exec(
    path,
  )?.[0] ?? "";
/**
 * A path as a message says it, about two lines at most: where it is longer, its
 * drive, "…", as many of its last folders as fit and its name, the middle of a
 * very long name left out too.
 */
export const pathInBrief = (path: string, most = 88) => {
  if (path.length <= most) return path;
  const drive = driveOf(path);
  const { folders, name } = pathCut(path.slice(drive.length));
  // The name's own room, "…" and a separator left for the folders before it.
  const letters = [...name];
  const room = most - drive.length - (folders ? 2 : 0);
  const last =
    letters.length > room
      ? `${letters.slice(0, room - 13).join("")}…${letters.slice(-12).join("")}`
      : name;
  let near = "";
  for (const folder of (folders.match(/[^\\/]*[\\/]/g) ?? []).toReversed()) {
    if (folder.length + near.length + last.length > room) break;
    near = folder + near;
  }
  return drive + (near === folders ? "" : `…${folders.at(-1)}`) + near + last;
};

/**
 * The folder a file's path is in, as `PathText` cuts a path: its folders,
 * without their last separator unless they are a root (`/`, `C:\`); none
 * for a bare name.
 */
export const folderOf = (path: string): string | undefined => {
  const { folders } = pathCut(path);
  if (folders === "") return undefined;
  return /^([\\/]+|[A-Za-z]:[\\/])$/.test(folders) ? folders : folders.replace(/[\\/]+$/, "");
};

/** One path, as `CodedText` shows it; `copy: false` where the screen offers no copy of it. */
export function PathText({ path, copy: copyable = true }: { path: string; copy?: boolean }) {
  const x = useText();
  const { folders, name } = pathCut(x.name.homeShort(path));
  const whole = x.name.ownPath(path);
  const now = useStoreNow();
  const copy = () =>
    void (navigator.clipboard?.writeText(whole) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) => now().toast({ key: copied ? "task.pathCopied" : "task.pathNotCopied" }));
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-0.5 align-bottom">
      <Hinted
        hint={whole}
        render={
          <code
            tabIndex={0}
            dir="ltr"
            className="inline-flex max-w-full min-w-0 rounded-sm align-bottom font-mono text-xs leading-[calc(5/3)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        }
      >
        {/* The folders give way first, then the last name. */}
        {folders ? (
          <span className="min-w-[calc(3ch+1px)] shrink-[1000] truncate">{folders}</span>
        ) : null}
        <span className="truncate">{name}</span>
      </Hinted>
      {copyable ? (
        <Hinted
          hint={x.t("task.copyPath")}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={x.t("task.copyPath")}
              onClick={copy}
            />
          }
        >
          <Copy aria-hidden />
        </Hinted>
      ) : null}
    </span>
  );
}

/**
 * A path on one line that never loses its end: too long, its start gives way
 * ("…/home/Music"), the home folder reads as `~`, and the whole path is its hint on hover. For every path a
 * screen shows on a line it can't wrap (DESIGN.md, Typography).
 */
export function PathEnd({ path, className }: { path: string; className?: string }) {
  const { homeShort, ownPath } = usePathWords();
  return (
    // The outer span lays out in the page's direction, so `ms-auto` means
    // what it says, and names the page's start side; the inner one cuts the
    // start, right to left, and aligns a path that fits to that side, which
    // Chromium's `match-parent` would put at the inner span's own start.
    <span
      title={ownPath(path)}
      className={cn("min-w-0 font-mono [--path-start:left] rtl:[--path-start:right]", className)}
    >
      <span dir="rtl" className="block truncate [text-align:var(--path-start)]">
        <bdi dir="ltr">{homeShort(path)}</bdi>
      </span>
    </span>
  );
}

/**
 * A title or another name on one line, cut at its own end: it reads in its
 * own direction, and stands where the line starts, as the page reads. In a
 * window that reads right to left, one with any letter of that side reads so
 * too, so a name such as an Arabic "1080p …" isn't cut at its beginning.
 * The line it is in must not wrap.
 */
export function OneLine({ children, ...props }: { children: string } & ComponentProps<"bdi">) {
  const x = useText();
  const own = x.dir === "rtl" && rtlLetter.test(children);
  return (
    <bdi
      dir={own ? "rtl" : "auto"}
      {...props}
      className={cn("inline-block max-w-full truncate align-bottom", props.className)}
    >
      {children}
    </bdi>
  );
}

/**
 * A file's name in the parts `FileName` draws: what gives way, the last word
 * before its extension, and the extension ("ubuntu-26.04-desktop", "-amd64"
 * and ".iso"), since that word is what tells two files of one maker apart. A
 * name with right-to-left letters keeps its last word with the rest: drawn
 * apart, its numbers and Latin words would change places with it.
 */
export const nameCut = (name: string) => {
  const [, start = name, word = "", ending = ""] =
    /^(.*?)((?!\.tar\.)[-_. ][^-_. ]{1,12})?((?:\.tar)?\.[^.\s]{1,16})$/s.exec(name) ?? [];
  return rtlLetter.test(name) ? { start: start + word, word: "", ending } : { start, word, ending };
};

/** A file's name on one line, cut in its middle so its end stays in view; whole in its hint. */
function FileName({ name }: { name: string }) {
  const { start, word, ending } = nameCut(name);
  return (
    // The extension always comes last, at the right, whatever letters the name
    // has, so none of them moves it among the words; those read in their own
    // direction.
    <span dir="ltr" title={name} className="inline-flex max-w-full align-bottom">
      <span dir="auto" className="inline-flex min-w-0">
        {/* The start gives way first, the last word only where it doesn't fit alone. */}
        <span className="truncate whitespace-pre">{start}</span>
        <span className="max-w-full shrink-0 truncate whitespace-pre">{word}</span>
      </span>
      <span className="shrink-0">{ending}</span>
    </span>
  );
}

/**
 * A task's title on one line, as `titleOf` gives it unless `title` says
 * otherwise. What ends in an extension keeps its end, whole in its hint: the
 * path of a file whose title the probe hasn't found yet (`PathEnd`), and the
 * name of a link's own file, cut in its middle. `whole` where the line wraps;
 * a file's name or path stays on one line there too.
 */
export function TaskTitle({
  t,
  title = titleOf(t),
  whole = false,
}: {
  t: Task;
  title?: string;
  whole?: boolean;
}) {
  if (t.input._tag === "file" && title === t.input.path)
    return <PathEnd path={title} className="block" />;
  if (t.summary?.sort !== undefined) return <FileName name={title} />;
  return whole ? <bdi>{title}</bdi> : <OneLine>{title}</OneLine>;
}
