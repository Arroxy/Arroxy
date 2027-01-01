// A word or a line of the open text being explained.  Kept by the page and not
// by what draws it, which comes and goes with the panel and the video's place,
// so that only a press ever asks.
import { useCallback, useEffect, useState } from "react";
import type { Kept, OpenFile, Spot } from "../room/room";
import { leave, leftOf } from "../room/left";
import { nameOf } from "../room/playing";
import type { Line } from "../room/player";
import type { ToldOf } from "../../settings/ai/ModelPicker";
import { useAnswerer, useAsk, useInto } from "./asking";

/** The line as it was pressed, whatever transcript is shown since. */
interface Pressed {
  readonly line: Line;
  readonly word?: Spot["word"];
  readonly of: Kept;
}
/** What was pressed, by the AI picked then, and its answer once it is asked for. */
export interface Explained {
  readonly pressed: Pressed;
  readonly by: string;
  /** The language it was to come in. */
  readonly into?: string | undefined;
  readonly id?: string | undefined;
  readonly asking: boolean;
  /** What more is being typed about it, and isn't asked yet. */
  readonly more?: string | undefined;
}
export interface Explaining extends Pressed {
  /** Its answer, by id; none before it is asked for, or where that was refused. */
  readonly id: string | undefined;
  readonly asking: boolean;
  /** The language it comes in; none is known before the first is picked. */
  readonly into: string | undefined;
  /** Whether another AI was picked since it was asked for. */
  readonly other: boolean;
  /** Asks for it, in the language named from then on; `told` as `useAsk`'s. */
  readonly ask: (into?: string, told?: ToldOf) => void;
  readonly more: string;
  readonly setMore: (typed: string) => void;
}

export function useExplain(file: OpenFile): {
  readonly now: Explaining | undefined;
  /** A press on Explain: asks at once where an AI and a language are picked. */
  readonly explain: (pressed: Pressed) => void;
  readonly end: () => void;
} {
  const send = useAsk(file.of);
  const { none, pick } = useAnswerer();
  const text = nameOf(file.of);
  const { into, setInto } = useInto(leftOf(text).explained?.into);
  const [now, setNow] = useState(() => leftOf(text).explained);
  useEffect(() => {
    // One left as it was being asked for would wait for an id nobody hears any more.
    leave(text, { explained: now?.asking ? undefined : now });
  }, [text, now]);
  const end = useCallback(() => setNow(undefined), []);
  const ask = async (pressed: Pressed, language: string, more?: string, told?: ToldOf) => {
    const mine = { pressed, by: pick, into: language, asking: true, more };
    setNow(mine);
    const { line, word, of } = pressed;
    const id = await send(
      {
        explain: {
          line: {
            transcript: {
              source: of.source,
              ...(of.language === undefined ? {} : { language: of.language }),
            },
            from: line.at,
            to: line.end,
          },
          ...(word === undefined ? {} : { word: line.text.slice(word.from, word.to) }),
        },
        language,
      },
      told,
    );
    // Another may have been pressed meanwhile.
    setNow((was) => (was === mine ? { ...mine, id, asking: false } : was));
  };
  return {
    now: now && {
      ...now.pressed,
      id: now.id,
      asking: now.asking,
      into,
      other: now.by !== pick,
      more: now.more ?? "",
      setMore: (more) => setNow((was) => was && { ...was, more }),
      ask: (to, told) => {
        if (to !== undefined) setInto(to);
        const language = to ?? into;
        if (language !== undefined && !none) void ask(now.pressed, language, now.more, told);
      },
    },
    explain: (pressed) =>
      none || into === undefined
        ? setNow({ pressed, by: pick, into, asking: false })
        : void ask(pressed, into),
    end,
  };
}
