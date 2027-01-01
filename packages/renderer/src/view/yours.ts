// The person's languages and ready questions as the core keeps them (the
// settings `your_languages` and `ready_questions`).
import { ReadyQuestion } from "@arroxy/contract/texts";
import type { textSettings } from "@arroxy/contract/texts";
import { useText } from "@/i18n";
import { useStore } from "@/store";

const NONE: ReadonlyArray<string> = [];

/** What `key` is set to, or ships as; undefined while the core says neither. */
const useValue = <T>(key: string): T | undefined => {
  const r = useStore().settings.find((q) => q.ref.key === key);
  return ((r?.spec as { readonly value?: T } | undefined)?.value ?? r?.shipped) as T | undefined;
};

/** The languages the person reads, the first of which summaries and explanations come in; none until they picked one. */
export const useYours = (): ReadonlyArray<string> =>
  useValue<ReadonlyArray<string>>("your_languages") ?? NONE;

/** The `ready_questions` setting's value. */
export type Ready = (typeof textSettings)["ready_questions"]["strict"]["Type"];
/** One as a button shows it: what it says and what it asks. */
export interface ReadyOne {
  readonly key: string;
  readonly name: string;
  readonly ask: string;
  readonly shown: boolean;
  /** Its place among the person's own; absent for one of Arroxy's. */
  readonly own?: number;
}

/** Arroxy's ready questions in the window's language, then the person's own, those that don't show too. */
export const useReady = (): ReadonlyArray<ReadyOne> => {
  const x = useText();
  const kept = useValue<Ready>("ready_questions");
  if (kept === undefined) return [];
  return [
    ...ReadyQuestion.strict.literals.map((id) => ({
      key: id,
      name: x.t(`code.ready_question.${id}.name`),
      ask: x.t(`code.ready_question.${id}.ask`),
      shown: kept.shown.includes(id),
    })),
    ...(kept.own ?? []).map(({ name, ask, off }, own) => ({
      key: `own ${own}`,
      name,
      ask,
      shown: off !== true,
      own,
    })),
  ];
};
