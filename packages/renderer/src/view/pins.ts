// The choices the person pinned to the top of every choice editor, as the
// core keeps them (the setting `pinned_choices`), and a way to change them.
import { type Pins, withPin, withPinOrder } from "@arroxy/client/pins";
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { type EditItem, useStore } from "@/store";
import type { Key } from "./choices";
import { unsavedBy, unsavedIn, unsavedToast } from "./refused";

type Change = { readonly choice: Key; readonly on: boolean; readonly kind: unknown };
// An order of the pinned choices, none being Arroxy's.
type Order = { readonly order: ReadonlyArray<Key> | undefined };
// Back to the pins Arroxy starts with, for good.
type Step = Change | Order | "back";
const step = (pins: Pins, by: Step): Pins =>
  by === "back" ? undefined : "order" in by ? withPinOrder(pins, by.order) : withPin(pins, by);

/**
 * The pins, a change showing at once; what pins or unpins a choice in an
 * editor of downloads that make `kind`; what puts the ones shown in another
 * order; and `back`, to the starting ones.
 */
export type PinsNow = {
  readonly pins: Pins;
  readonly pin: (change: Change) => void;
  readonly arrange: (order: ReadonlyArray<Key> | undefined) => void;
  readonly back: () => void;
};
const PinsCtx = createContext<PinsNow | undefined>(undefined);

/** The pins, for an editor; undefined from a core that keeps none, whose rows then have no pin. */
export const usePins = () => useContext(PinsCtx);

/**
 * Sends the window's changes to the pins, one queue for every editor, so a
 * pin made just before its editor closed is saved too. The setting is
 * written whole, so a change goes out on the revision it was made on; where
 * another window or the phone wrote first, it is made again on what that one
 * left, and neither loses a pin.
 */
export function PinsProvider({ children }: { children: ReactNode }) {
  const s = useStore();
  const record = s.settings.find((q) => q.ref.key === "pinned_choices");
  const stored = record?.spec.value as Pins;
  const [waiting, setWaiting] = useState<ReadonlyArray<Step>>([]);
  // The write under way: the revision it went out on, how many changes it took and, once
  // answered, whether to wait for the record to move past that revision before the next.
  const [sent, setSent] = useState<{
    readonly on: string;
    readonly took: number;
    readonly answer?: "saved" | "stale";
  }>();
  const revision = record?.revision;
  useEffect(() => {
    if (record === undefined || revision === undefined) return;
    if (sent !== undefined) {
      if (sent.answer === undefined || revision === sent.on) return;
      if (sent.answer === "saved") setWaiting((w) => w.slice(sent.took));
      setSent(undefined);
      return;
    }
    if (waiting.length === 0) return;
    const now = { on: revision, took: waiting.length };
    setSent(now);
    const value = waiting.reduce(step, stored) ?? null;
    // What the record won't show: nothing changed, or it wasn't saved.
    const drop = () => {
      setWaiting((w) => w.slice(now.took));
      setSent(undefined);
    };
    s.edit([{ ref: record.ref, patch: { value }, revision } as EditItem]).then(
      (r) => {
        const one = r.results[0];
        if (one?.outcome === "changed") return setSent({ ...now, answer: "saved" });
        if (one?.skipped.some((k) => k.code === "changed_since"))
          return setSent({ ...now, answer: "stale" });
        const why = unsavedIn(r);
        if (why !== undefined) s.toast(unsavedToast(why));
        drop();
      },
      (e: unknown) => {
        s.toast(unsavedToast(unsavedBy(e)));
        drop();
      },
    );
  }, [record, revision, sent, stored, waiting, s]);
  const pins = useMemo(
    () => ({
      pins: waiting.reduce(step, stored),
      pin: (change: Change) => setWaiting((w) => [...w, change]),
      arrange: (order: ReadonlyArray<Key> | undefined) => setWaiting((w) => [...w, { order }]),
      back: () => setWaiting((w) => [...w, "back" as const]),
    }),
    [waiting, stored],
  );
  return createElement(PinsCtx.Provider, { value: record && pins }, children);
}
