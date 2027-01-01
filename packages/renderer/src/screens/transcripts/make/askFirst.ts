// What a press that makes transcripts asks before it does anything: whether so
// many hours may be heard, where the core asks for that yes, and whether a
// speech model may be got, while this computer has none, or whether an AI of
// theirs translates them.  Every such press
// goes through `sendAsked` (view/action.ts), whichever screen it is on; the
// question itself is Question.tsx's.
import type { Action, Fill, Store, TextModel, Toast, WriteReport } from "@/store";
import { shared } from "../../../lib/shared.ts";
import { slotOf } from "../../../view/slots.ts";
import type { ModelPicked } from "../../settings/ai/ModelPicker";

/** How much a write would do, as the core counts it (contract `TextsSize`). */
export type TextsSize = {
  readonly videos: number;
  /** In ms, those of unknown length aside. */
  readonly length: number;
  readonly unknownLength?: number;
  /** The AI that translates so many of them. */
  readonly ai?: AiAsked & { readonly videos: number };
};
/** An AI of the person's as the core asks about it (contract, `AiAsked`). */
export interface AiAsked {
  readonly pick: ModelPicked;
  readonly name: string;
  readonly costs?: boolean;
}
/** The speech model that comes first, and the most a language of it takes to get. */
export type FirstModel = { readonly name: string; readonly most: number };

/** What a press that makes texts takes, or who would answer a question (`askWho`). */
type About =
  | {
      readonly action: Action;
      readonly size: TextsSize | undefined;
      readonly model: FirstModel | undefined;
    }
  | { readonly who: AiAsked };
export type Asking = About & {
  readonly id: number;
  readonly answer: (yes: boolean) => void;
};
/** The questions that stand, the first of them shown. */
export const asking = shared<ReadonlyArray<Asking>>([]);

let asked = 0;
const ask = (q: About) =>
  new Promise<boolean>((done) => {
    const id = ++asked;
    const answer = (yes: boolean) => {
      asking.set(asking.get().filter((o) => o.id !== id));
      done(yes);
    };
    asking.set([...asking.get(), { ...q, id, answer }]);
  });

/** Whether a question about a video may go to this AI, which the page didn't name or said costs nothing. */
export const askWho = (who: AiAsked) => ask({ who });

const hearing = new Set(["make_text", "text_from_sound", "make_texts_again"]);

/** The model for what is spoken, while none of its files is here or on its way; it comes with the first transcript made from a sound. */
export const firstModel = (
  models: ReadonlyArray<TextModel> | undefined,
): FirstModel | undefined => {
  const speech = models?.find((m) => m.does === "speech");
  if (speech === undefined || speech.size > 0 || speech.progress !== undefined) return undefined;
  const sizes = speech.languages.flatMap((l) => (l.mark === "none" ? [] : [l.size]));
  return sizes.length === 0 ? undefined : { name: speech.message, most: Math.max(...sizes) };
};

// Whether the person said yes to getting one, which they did for every video to come: where sites
// have captions it may not be got for long.  Forgotten once one is here, so it is asked anew after
// the person removed it.
const AGREED = "arroxy.speechModel.agreed";
const agreed = () => {
  try {
    return localStorage.getItem(AGREED) !== null;
  } catch {
    return false;
  }
};
const setAgreed = (yes: boolean) => {
  try {
    if (yes) localStorage.setItem(AGREED, "1");
    else localStorage.removeItem(AGREED);
  } catch {
    // Asked again the next time.
  }
};
const modelToAsk = async (s: Pick<Store, "textModels">): Promise<FirstModel | undefined> => {
  const model = firstModel(await s.textModels().catch(() => undefined));
  if (model === undefined) setAgreed(false);
  return agreed() ? undefined : model;
};

// The actions pressed where the model's size stands beside the button.
const told = new WeakSet<Action>();
/** `a`, for a press beside which the person reads what the model takes, so it isn't asked again. */
export const sizeTold = (a: Action): Action => {
  told.add(a);
  return a;
};

const sizeAsked = (r: WriteReport | undefined): TextsSize | undefined => {
  const k = r?.results.flatMap((o) => o.skipped).find((s) => s.code === "texts_unconfirmed");
  return (k?.params as { readonly size: TextsSize } | undefined)?.size;
};

/** Sends `a`, once the person said yes to what has to be asked first; undefined where they said no. */
export const sendAsked = async (
  s: Pick<Store, "send" | "textModels">,
  a: Action,
  fills: ReadonlyArray<Fill>,
): Promise<WriteReport | undefined> => {
  const slot = slotOf(a, "textsOk");
  if (slot === undefined) return s.send(a, fills);
  // One heard in the wrong language is heard again once the person says which it is.
  const hears = hearing.has(a.code) || a.code === "say_language";
  let model = hears && !told.has(a) ? await modelToAsk(s) : undefined;
  let report = await s.send(a, fills, { dryRun: model !== undefined });
  let size = sizeAsked(report);
  // Refused for another reason, or nothing is left to make.
  if (size === undefined && !report?.results.some((o) => o.outcome === "changed")) return report;
  // Nothing is heard.
  if (size?.ai?.videos === size?.videos && size !== undefined) model = undefined;
  while (size !== undefined || model !== undefined) {
    if (!(await ask({ action: a, size, model }))) return undefined;
    if (model !== undefined) setAgreed(true);
    model = undefined;
    report = await s.send(a, size === undefined ? fills : [...fills, { at: slot.at, value: size }]);
    size = sizeAsked(report);
  }
  return report;
};

// How many of the lines that say how the making goes are on the screen.
let lines = 0;
export const lineShows = () => {
  lines++;
  return () => void lines--;
};
/** What says that those of a set have begun, where no line of the screen does. */
export const startedToast = (
  a: Action,
  r: WriteReport,
  show: () => void,
): Omit<Toast, "id"> | undefined => {
  const some = r.results.some((o) => o.outcome === "changed");
  if (a.reach === undefined || !some || lines > 0) return undefined;
  return hearing.has(a.code)
    ? { key: "making.started", show }
    : a.code === "translate_text"
      ? { key: "making.startedTranslating", show }
      : undefined;
};
