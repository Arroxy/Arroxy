// Gives the browser's permission for sites back.  Two things need it, the
// button and the sign-ins the person lets Arroxy use, and neither may take
// it from the other.
//
// Callers can rely on:
// - **Only what nothing needs any more goes back,** whoever says it is done
//   with it, and nothing while that can't be told.
// - **A wide permission stays while a narrower one that is needed hangs on
//   it:** a browser that allowed every site may not write a single one down
//   that is asked for after, and only the person could give it again.

import type { Browser } from "../browser.ts";
import { EVERY } from "./settings.ts";

interface Needs {
  readonly ready: Promise<unknown>;
  /** What it needs now; none where it can't tell. */
  readonly origins: () => ReadonlyArray<string> | undefined;
}
const hostOf = (origin: string) => origin.replace(/^\*:\/\/\*\.|\/\*$/g, "");
/** Whether the permission `wide` has `origin` in it. */
const covers = (wide: string, origin: string) =>
  EVERY.includes(wide) || hostOf(origin).endsWith(`.${hostOf(wide)}`);

export const makePermits = (permissions: Browser["permissions"]) => {
  const all: Array<Needs> = [];
  return {
    neededBy: (n: Needs) => void all.push(n),
    giveBack: async (origins: ReadonlyArray<string>): Promise<void> => {
      await Promise.all(all.map((n) => n.ready));
      const { origins: held = [] } = await permissions.getAll();
      const needs = all.map((n) => n.origins());
      if (needs.includes(undefined)) return;
      const needed = needs.flatMap((n) => n ?? []);
      const hang = needed.filter((o) => !held.includes(o));
      const gone = origins.filter((o) => !needed.includes(o) && !hang.some((h) => covers(o, h)));
      // One after another: with every site's gone, a site's own may be left.
      for (const o of gone)
        // With no answer it is given back all the same.
        if (await permissions.contains({ origins: [o] }).catch(() => true))
          await permissions.remove({ origins: [o] }).catch(() => false);
    },
  };
};
export type Permits = ReturnType<typeof makePermits>;
