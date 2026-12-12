import type { Task } from "../store";
import { questionOf } from "./task.ts";

/**
 * What a paste's steps remember of the questions their person answered:
 * for each task, the `opened` of the question answered last. The core's
 * record may still show that question for a moment after the answer is
 * sent, and it is not asking again until a question with another `opened`
 * stands in it.
 */
export type Answered = Map<string, string>;

/** Notes that the question `t` shows now, if any, has been answered. */
export function noteAnswered(answered: Answered, t: Task): void {
  const q = questionOf(t);
  if (q !== undefined) answered.set(t.ref.id, String(q.opened));
}

/**
 * The step to go to once the one at `here` in `live` is answered: the next
 * still asking, after it and then from the start, never a question already
 * answered whose record has not changed yet. Undefined when none is left.
 */
export function nextAsking(
  live: ReadonlyArray<string>,
  here: number,
  taskOf: (id: string) => Task | undefined,
  answered: Answered,
): string | undefined {
  return [...live.slice(here + 1), ...live.slice(0, here)].find((id) => {
    const t = taskOf(id);
    const q = t && questionOf(t);
    return q !== undefined && answered.get(id) !== String(q.opened);
  });
}
