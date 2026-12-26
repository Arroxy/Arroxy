// The queue's side pane while the paste bar draws into it: the paste's
// choices ("This download", or "These N downloads"), Several links'
// composer, or a paste of several links. The paste bar owns what it edits,
// so the window gives it a slot in the pane and the bar draws into it; only
// one of them shows at a time, and a download's details take the pane's
// place.
import { createContext, useContext, useEffect } from "react";
import { PaneForm, type PaneShown } from "@/components/pane";
import type { Refused } from "@/view/layer";
import { useTopCorners } from "@/view/topRow";

/** What the paste bar shows in the side pane. */
export type PasteShows = "choices" | "several" | "paste";

export type PastePane = {
  /** What the pane shows of the paste bar's, if anything. */
  shows: PasteShows | undefined;
  /** Shows `what` in the pane, or closes it. */
  show: (what: PasteShows | undefined) => void;
  /** Closes the pane if it shows `what`, and leaves it otherwise. */
  hide: (what: PasteShows) => void;
  /** The pane's slot, once it is drawn. */
  slot: HTMLElement | null;
  /** How the pane shows now, beside the queue or as a page over it, for what is drawn into the slot. */
  form: PaneShown;
  /**
   * The bar's change to the paste's options is still on its way to the core:
   * a pasted link's own Download, in the pane, waits for it, or it would send
   * what the core has already moved past and be refused.
   */
  writing: boolean;
  /** A value of the paste's options the core refuses, which holds that Download too until it is mended. */
  refused: Refused | undefined;
  setWriting: (writing: boolean, refused?: Refused) => void;
};

export const PastePaneContext = createContext<PastePane>({
  shows: undefined,
  show: () => {},
  hide: () => {},
  slot: null,
  form: { page: false, back: "", top: undefined },
  writing: false,
  refused: undefined,
  setWriting: () => {},
});

export const usePastePane = () => useContext(PastePaneContext);

/**
 * The slot in the side pane. It tells the window how the pane shows, which
 * only its place in the pane knows, and the bar's drawing carries that over.
 */
export function PastePaneSlot({
  setSlot,
  setForm,
}: {
  setSlot: (el: HTMLElement | null) => void;
  setForm: (form: PaneShown) => void;
}) {
  const form = useContext(PaneForm);
  const { page, back } = form;
  const top = useTopCorners();
  useEffect(() => setForm({ page, back, top }), [setForm, page, back, top]);
  return <div ref={setSlot} className="flex min-h-0 min-w-0 flex-1 flex-col" />;
}
