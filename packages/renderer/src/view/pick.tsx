// A folder or a file on the core's computer, as a person gives it: in the
// desktop app's own chooser, else typed into a small dialog, since a
// browser, maybe on another device, can open no chooser on that computer.
// The dialog is the last resort DESIGN.md allows: an action runs from
// details, rows and toasts alike, so no one pane can hold the field.
import { createContext, type ReactNode, useContext, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type Need, useStoreNow } from "@/store";
import { type Unsaved, unsavedBy, useUnsavedText } from "./refused";

/** What a picked path came to: what the caller made of it, or why the core didn't save it. */
export type Used<T> = { readonly done: T } | { readonly unsaved: Unsaved };

type Pick = <T>(
  need: Need,
  title: string,
  o: { readonly at?: string; readonly use: (path: string) => Promise<Used<T>> },
) => Promise<Used<T> | undefined>;

type Asking = {
  readonly id: number;
  readonly need: Need;
  readonly title: string;
  readonly at: string;
  readonly use: (path: string) => Promise<Used<unknown>>;
  readonly done: (answer: Used<unknown> | undefined) => void;
};

// What `use` came to, a call that failed included.
const tried = <T,>(take: (path: string) => Promise<Used<T>>, path: string): Promise<Used<T>> =>
  take(path).catch((e: unknown) => ({ unsaved: unsavedBy(e) }));

const Ask = createContext<
  ((a: Omit<Asking, "id" | "done">) => Promise<Used<unknown> | undefined>) | null
>(null);

/**
 * A folder or a file on the core's computer that the person picks,
 * starting at `at`, titled `title`, handed to `use`: answers what `use`
 * came to, or undefined when they cancel; it never rejects. A typed path
 * the core didn't save keeps its dialog open, saying why, for another try,
 * so only the app's own chooser answers `unsaved`, which the caller says.
 */
export function usePick(): Pick {
  const now = useStoreNow();
  const x = useText();
  const ask = useContext(Ask);
  return async <T,>(
    need: Need,
    title: string,
    { at, use }: { readonly at?: string; readonly use: (path: string) => Promise<Used<T>> },
  ): Promise<Used<T> | undefined> => {
    const s = now();
    if (s.pick) {
      const paths = await s.pick(need, title, at).catch((e: unknown) => {
        s.toast({
          key: "pick.failed",
          values: { reason: x.failure(e) },
        });
        return [];
      });
      return paths[0] === undefined ? undefined : tried(use, paths[0]);
    }
    if (!ask) throw new Error("usePick outside PickProvider");
    return (await ask({ need, title, at: at ?? "", use })) as Used<T> | undefined;
  };
}

/** `usePick` for any number of files: the app's own chooser hands over all of them at once, a typed path is one. */
export function usePickFiles(): <T>(
  title: string,
  use: (paths: ReadonlyArray<string>) => Promise<Used<T>>,
) => Promise<Used<T> | undefined> {
  const now = useStoreNow();
  const x = useText();
  const one = usePick();
  return async (title, use) => {
    const { pick, toast } = now();
    if (pick === undefined) return one("file", title, { use: (path) => use([path]) });
    const paths = await pick("files", title).catch((e: unknown) => {
      toast({ key: "pick.failed", values: { reason: x.failure(e) } });
      return [];
    });
    return paths.length === 0 ? undefined : use(paths);
  };
}

/** Where a window without the desktop app's chooser asks for a typed path. */
export function PickProvider({ children }: { children: ReactNode }) {
  const [asking, setAsking] = useState<Asking>();
  const open = useRef<Asking | undefined>(undefined);
  const asks = useRef(0);
  const ask = useRef(
    (a: Omit<Asking, "id" | "done">) =>
      new Promise<Used<unknown> | undefined>((done) => {
        // A second ask ends the first, which answers as a cancel.
        open.current?.done(undefined);
        open.current = { ...a, id: ++asks.current, done };
        setAsking(open.current);
      }),
  ).current;
  // Closes `a`, unless a newer ask has taken its place.
  const close = (a: Asking) => {
    if (open.current !== a) return;
    open.current = undefined;
    setAsking(undefined);
  };
  return (
    <Ask.Provider value={ask}>
      {children}
      {asking ? <Typed key={asking.id} asking={asking} close={close} /> : null}
    </Ask.Provider>
  );
}

function Typed({ asking, close }: { asking: Asking; close: (a: Asking) => void }) {
  const x = useText();
  const unsavedText = useUnsavedText();
  // Shown as the person knows it; left as it is, it is the path the core gave.
  const [at] = useState(() => x.name.ownPath(asking.at));
  const [text, setText] = useState(at);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<Unsaved>();
  const field = useId();
  const problem = useId();
  // Focus goes back where it was when the ask opened, such as the action's button.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const path = text === at ? asking.at : text.trim();
  const cancel = () => {
    if (busy) return;
    asking.done(undefined);
    close(asking);
  };
  // The dialog stays until the core has answered, saying why it didn't save.
  const submit = async () => {
    if (!path || busy) return;
    setBusy(true);
    setWhy(undefined);
    const used = await tried(asking.use, path);
    if ("unsaved" in used) {
      setWhy(used.unsaved);
      return setBusy(false);
    }
    asking.done(used);
    close(asking);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && cancel()}>
      <DialogContent className="sm:max-w-md" finalFocus={opener}>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{asking.title}</DialogTitle>
            <DialogDescription>{x.t(`pick.typed.${asking.need}`)}</DialogDescription>
          </DialogHeader>
          <Label htmlFor={field} className="sr-only">
            {x.t(`pick.label.${asking.need}`)}
          </Label>
          <Input
            id={field}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setWhy(undefined);
            }}
            dir="ltr"
            spellCheck={false}
            autoFocus
            readOnly={busy}
            aria-invalid={why !== undefined || undefined}
            aria-describedby={why !== undefined ? problem : undefined}
            className="font-mono"
          />
          {why !== undefined ? (
            <p id={problem} role="alert" className="text-sm text-destructive">
              {unsavedText(why)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {x.t("pick.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!path || busy}
              focusableWhenDisabled
              aria-busy={busy || undefined}
            >
              {busy ? <Spinner aria-hidden className="size-3" /> : null}
              {asking.title}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
