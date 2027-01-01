// Runs the command table's commands: one key listener for the window, which
// tries the scopes from the focused element outwards, each area made by
// `useArea` and then the window, and runs the first command whose keys
// match and that a mounted component has bound and enabled. A key a widget
// or text field took for itself (`preventDefault`) runs nothing, nor does a
// key held down. In a text field, a key typing could make is the field's:
// only keys with Cmd or Ctrl (or Alt outside macOS) reach a command, and
// none in an area where no text is typed.
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
} from "react";
import { type Keys, matches, untypable } from "./keys";
import { type CommandId, commands, type Scope, scopes } from "./table";

type Binding = {
  readonly area: RefObject<HTMLElement | null> | undefined;
  readonly run: RefObject<() => void>;
  readonly enabled: RefObject<() => boolean>;
};
const bound = new Map<CommandId, Array<Binding>>();
const ids = Object.keys(commands) as ReadonlyArray<CommandId>;

/** The keys of a command, for its hint. */
export const keysOf = (id: CommandId): Keys => commands[id].keys;

/** An element its scope's commands work inside: spread it on the element, pass it to `useCommand`. */
export type Area = {
  readonly ref: RefObject<HTMLElement | null>;
  readonly "data-commands": Exclude<Scope, "window">;
};

/** Makes an area of `scope` for one element, on the element's own ref if it has one. */
export function useArea<E extends HTMLElement>(
  scope: Exclude<Scope, "window">,
  own?: RefObject<E | null>,
) {
  const made = useRef<E>(null);
  return { ref: own ?? made, "data-commands": scope } as const;
}

const NoCommandsCtx = createContext(false);

/**
 * A picture of the window drawn from its own parts, such as first start's
 * demonstration: nothing inside binds a command, so no key reaches it.
 */
export function NoCommands({ children }: { children: ReactNode }) {
  return <NoCommandsCtx.Provider value>{children}</NoCommandsCtx.Provider>;
}

/**
 * Binds a command to what it does while the calling component is mounted,
 * unless it is inside `NoCommands`.
 * An area's command takes the area it acts in; `enabled` says when it may
 * run, so its keys pass on to whatever else takes them while it can't.
 */
export function useCommand(
  id: CommandId,
  run: () => void,
  o: { area?: Area; enabled?: () => boolean } = {},
) {
  const runRef = useRef(run);
  const enabledRef = useRef(o.enabled ?? yes);
  useEffect(() => {
    runRef.current = run;
    enabledRef.current = o.enabled ?? yes;
  });
  const where = o.area?.ref;
  const pictured = useContext(NoCommandsCtx);
  useEffect(() => {
    if (pictured) return;
    const b: Binding = { area: where, run: runRef, enabled: enabledRef };
    bound.set(id, [...(bound.get(id) ?? []), b]);
    return () => void bound.set(id, bound.get(id)?.filter((x) => x !== b) ?? []);
  }, [id, where, pictured]);
}
const yes = () => true;

const typing = (t: Element | null) =>
  // A slider's own element is an input too, in which nothing is typed: the keys it moves by it takes itself.
  !!t?.closest(
    "input:not([type=range]), textarea, select, [contenteditable]:not([contenteditable=false])",
  );

/** Runs the command a key press asks for, if any; answers whether one ran. Keeps a held Enter one press of its button. */
export function dispatch(e: KeyboardEvent): boolean {
  const target = e.target instanceof Element ? e.target : null;
  // Enter held on a button would press it again at each repeat, or press the button its press
  // moved focus to, such as a question's yes; Space presses as it is let go.
  if (e.repeat && e.key === "Enter" && target?.closest("button")) e.preventDefault();
  if (e.defaultPrevented || e.repeat) return false;
  const inField = typing(target);
  const places: Array<[string, Element | null]> = [];
  for (
    let el = target?.closest("[data-commands]");
    el;
    el = el.parentElement?.closest("[data-commands]")
  )
    places.push([el.getAttribute("data-commands") ?? "", el]);
  places.push(["window", null]);
  for (const [scope, el] of places)
    for (const id of ids) {
      const c = commands[id];
      if (c.scope !== scope || !matches(e, c.keys)) continue;
      if (inField && (!scopes[c.scope].text || !untypable(c.keys))) continue;
      const b = bound
        .get(id)
        ?.findLast((x) => (x.area?.current ?? null) === el && x.enabled.current());
      if (!b) continue;
      e.preventDefault();
      b.run.current();
      return true;
    }
  return false;
}

/** Runs a command of the whole window, as its keys would, if a mounted component has bound it. */
export function runCommand(id: CommandId) {
  bound
    .get(id)
    ?.findLast((b) => b.area === undefined && b.enabled.current())
    ?.run.current();
}

/** Listens for the window's keys, for `dispatch`; the app calls it once. */
export function useCommandKeys() {
  useEffect(() => {
    window.addEventListener("keydown", dispatch);
    return () => window.removeEventListener("keydown", dispatch);
  }, []);
}
