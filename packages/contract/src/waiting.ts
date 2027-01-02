// What tells one wait for the person from another, among the downloads that
// need them: the one rule of who tells of each wait once, as the Telegram bot
// and the webhook do.

type Obj = { readonly [k: string]: unknown };

/** Of a task's record, what `waitKey` reads. */
export const waitFields = ["epoch", "trouble", "state.question.opened"] as const;
/** The downloads that wait for the person, failures aside, which are ends. */
export const waitsForPerson = { state: ["queued", "active"], needsPerson: true } as const;

/**
 * The same as long as a download waits for the same thing, over restarts of the
 * core too: a hold and what it is about, so that all who wait for one sign-in
 * share it, or a question and its round.  `fields`: `waitFields`, as a
 * projected record gives them.
 */
export const waitKey = (task: string, fields: Obj): string => {
  const { code, about } = (fields["trouble"] ?? {}) as {
    readonly code?: string;
    readonly about?: string;
  };
  return JSON.stringify(
    code === undefined
      ? [task, fields["epoch"], fields["state.question.opened"] ?? null]
      : [code, about ?? null],
  );
};
