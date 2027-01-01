// An AI's words, in the little Markdown the contract gives an answer
// (records.ts, AiAnswerRecord).  They may repeat a stranger's, so nothing in them is
// more than words, but for a time, which leads to that moment of the video.
import { Fragment, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useRoom } from "../room/room";
import type { Line } from "../room/player";

const TIME = String.raw`(?:\d+:)?\d{1,2}:\d{2}`;
/** One time in brackets, or several, as some models write them, with the marks after it, which stay beside it. */
const TIMES = new RegExp(
  String.raw`(\[${TIME}(?:\s*[-\u2013,;]\s*${TIME})*\][.,;:!?)\u3002\uff0c]*)`,
  "u",
);
const MARKED = /(\*\*[^*\n]+\*\*|\*[^*\s](?:[^*\n]*[^*\s])?\*)/u;

/** An answer with its times as a note has them (notes.ts): each that of the line it leads to, written by `moment`, and leading nowhere. */
export const unbracketed = (
  text: string,
  lines: ReadonlyArray<Line>,
  moment: (ms: number) => string,
): string => {
  const written = (time: string) => {
    const at = startOf(lines, msOf(time));
    return at === undefined ? time : moment(at);
  };
  return text
    .split(TIMES)
    .map((part, i) =>
      i % 2 === 1
        ? part
            .replace(/^\[([^\]]*)\]/u, "$1")
            .replace(new RegExp(TIME, "gu"), (time) => written(time))
        : part,
    )
    .join("");
};

const msOf = (time: string): number =>
  time.split(":").reduce((n, part) => n * 60 + Number(part), 0) * 1000;
/** Where the line said at a time begins, as a time names its whole second alone; none after the text's end. */
const startOf = (lines: ReadonlyArray<Line>, ms: number): number | undefined => {
  const last = lines.at(-1);
  if (last === undefined || ms > last.end) return undefined;
  return (
    lines.find((l) => Math.floor(l.at / 1000) * 1000 === ms) ??
    lines.findLast((l) => l.at <= ms) ??
    lines[0]!
  ).at;
};

export function MomentButton({ at }: { at: number }) {
  const x = useText();
  const { playFrom } = useRoom();
  const time = x.moment(at);
  return (
    <Button
      size="xs"
      variant="ghost"
      aria-label={x.t("text.playFrom", { time })}
      title={x.t("text.playFrom", { time })}
      className="mx-px h-5 rounded-sm bg-primary/10 px-1.5 align-baseline text-xs text-primary tabular-nums hover:bg-primary/20 hover:text-primary"
      onClick={() => playFrom(at)}
    >
      {time}
    </Button>
  );
}

/** One line of it, its bold words and its times. */
function Inline({ text }: { text: string }) {
  const { lines } = useRoom();
  return text.split(TIMES).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap">
        {(part.match(new RegExp(TIME, "gu")) ?? []).map((t, n) => {
          const at = startOf(lines, msOf(t));
          return at === undefined ? <span key={n}>{t}</span> : <MomentButton key={n} at={at} />;
        })}
        {part.slice(part.indexOf("]") + 1)}
      </span>
    ) : (
      <Fragment key={i}>
        {part
          .split(MARKED)
          .map((s, n) =>
            n % 2 === 0 ? (
              <Fragment key={n}>{s}</Fragment>
            ) : s.startsWith("**") ? (
              <strong key={n}>{s.slice(2, -2)}</strong>
            ) : (
              <em key={n}>{s.slice(1, -1)}</em>
            ),
          )}
      </Fragment>
    ),
  );
}

type Block =
  | { readonly is: "heading" | "paragraph"; readonly text: string }
  | { readonly is: "list"; readonly numbered: boolean; readonly items: ReadonlyArray<string> };
const blocksOf = (text: string): ReadonlyArray<Block> => {
  const out: Array<Block> = [];
  // Whether the line before belongs to the block a line would go on with.
  let open = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const last = out.at(-1);
    const item = /^(?:[-*\u2022]|(\d+)[.)])\s+(.*)$/u.exec(line);
    const heading = /^#{1,6}\s+(.*)$/u.exec(line);
    if (line === "") {
      open = false;
      continue;
    }
    if (item) {
      const numbered = item[1] !== undefined;
      if (last?.is === "list" && last.numbered === numbered)
        out[out.length - 1] = { ...last, items: [...last.items, item[2]!] };
      else out.push({ is: "list", numbered, items: [item[2]!] });
    } else if (heading) out.push({ is: "heading", text: heading[1]!.replaceAll("**", "") });
    else if (open && last?.is === "paragraph")
      out[out.length - 1] = { ...last, text: `${last.text} ${line}` };
    else out.push({ is: "paragraph", text: line });
    open = true;
  }
  return out;
};

export function Words({ text, language }: { text: string; language?: string | undefined }) {
  return (
    <div
      dir="auto"
      lang={language}
      className="flex min-w-0 flex-col gap-3 text-sm leading-6 break-words"
    >
      {blocksOf(text).map((b, i): ReactNode => {
        if (b.is === "heading")
          return (
            <h3 key={i} className="mt-2 text-base font-semibold first:mt-0">
              <Inline text={b.text} />
            </h3>
          );
        if (b.is !== "list")
          return (
            <p key={i}>
              <Inline text={b.text} />
            </p>
          );
        const List = b.numbered ? "ol" : "ul";
        return (
          <List
            key={i}
            className={`flex flex-col gap-1.5 ps-5 ${b.numbered ? "list-decimal" : "list-disc"}`}
          >
            {b.items.map((item, n) => (
              <li key={n}>
                <Inline text={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
