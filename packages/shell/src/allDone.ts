/** Waits for each of `parts` to end, whether or not another failed, then fails as the first that did. */
export const allDone = async (parts: ReadonlyArray<Promise<unknown>>): Promise<void> => {
  for (const d of await Promise.allSettled(parts)) if (d.status === "rejected") throw d.reason;
};
