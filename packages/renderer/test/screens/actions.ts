// A count of the actions a person takes in the window, for a check that
// holds a job to a budget of them (CONTRIBUTING.md, "Use it cold"): the
// journey's page, through which each click, tap, key press, fill and typing
// counts as one action, and focusing an element as one too, since a person
// reaches it by a click or Tab.  What only reads or waits counts nothing.
import type { Page } from "playwright";

/**
 * The page that counts what is done through it, and the actions so far,
 * each as `<verb> <target>`.
 */
export type Counted = {
  readonly page: Page;
  readonly actions: ReadonlyArray<string>;
};

// A Locator's and a Page's verbs a person does, and those of their keyboard and mouse.
const acts = new Set([
  "click",
  "dblclick",
  "tap",
  "check",
  "uncheck",
  "setChecked",
  "selectOption",
  "selectText",
  "fill",
  "clear",
  "type",
  "pressSequentially",
  "press",
  "setInputFiles",
  "dragTo",
  "dragAndDrop",
  "focus",
]);
const keyboardActs = new Set(["press", "type", "insertText", "down"]);
const mouseActs = new Set(["click", "dblclick", "down", "wheel"]);
// What gives a Locator, whose actions count too.
const makesLocator = new Set([
  "locator",
  "getByRole",
  "getByText",
  "getByLabel",
  "getByPlaceholder",
  "getByAltText",
  "getByTitle",
  "getByTestId",
  "filter",
  "first",
  "last",
  "nth",
  "and",
  "or",
  "describe",
]);

/**
 * `page` as a person's hands on it: whatever is done through the page this
 * answers, or through a locator, keyboard or mouse it gives, is counted in
 * `actions`; what is done through `page` itself is not, as a check's own
 * setting up.
 */
export function countActions(page: Page): Counted {
  const actions: Array<string> = [];
  const wrap = <T extends object>(target: T, verbs: ReadonlySet<string>, what: string): T =>
    new Proxy(target, {
      get(t, prop, _receiver) {
        if (prop === "keyboard")
          return wrap(Reflect.get(t, prop, t) as object, keyboardActs, "keyboard");
        if (prop === "mouse") return wrap(Reflect.get(t, prop, t) as object, mouseActs, "mouse");
        const v: unknown = Reflect.get(t, prop, t);
        if (typeof v !== "function" || prop === "constructor" || typeof prop !== "string") return v;
        const f = v as (...args: Array<unknown>) => unknown;
        return (...args: Array<unknown>) => {
          if (verbs.has(prop))
            actions.push(
              `${prop} ${what === "locator" ? String(t) : `${what} ${args.map((a) => JSON.stringify(a)).join(" ")}`}`,
            );
          const out = f.apply(t, args);
          return makesLocator.has(prop) ? wrap(out as object, acts, "locator") : out;
        };
      },
    });
  return { page: wrap(page, acts, "page"), actions };
}

/** Fails unless `c` took at most `budget` actions for `job`, naming each it took. */
export function withinBudget(c: Counted, budget: number, job: string) {
  if (c.actions.length > budget)
    throw new Error(
      `${job} took ${c.actions.length} actions, over its budget of ${budget}:\n${c.actions.map((a) => `- ${a}`).join("\n")}`,
    );
}
