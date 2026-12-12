// The core's asks for feedback and for a star on GitHub: notices on
// the queue's record that only a person's client gets. Where one shows is the
// window's: a card in the sidebar while it is open, else a line on the queue.
import { useSidebar } from "@/components/ui/sidebar";
import { useFeedbackPane } from "./nav";

/** Whether a notice is an ask. */
export const isAsk = (n: { readonly code: string }) =>
  n.code === "feedback_ask" || n.code === "star_ask";

/**
 * Where the ask stands now: as the sidebar's card while the sidebar is open
 * (in less room it is a sheet that is closed, so the queue's line shows it),
 * else as the queue's line; in neither while the feedback form is open.
 */
export function useAskPlace(): "card" | "line" | "none" {
  const { state, isMobile } = useSidebar();
  const form = useFeedbackPane();
  return form.open ? "none" : !isMobile && state === "expanded" ? "card" : "line";
}
