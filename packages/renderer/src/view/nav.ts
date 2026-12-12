// The window's screens, and how a screen shows another one.
import { createContext, useContext } from "react";

export type Screen =
  | "queue"
  | "done"
  | "profiles"
  | "signIns"
  | "explore"
  | "agents"
  | "settings"
  // The preview page of a feature that isn't built yet: the one `At.coming` names.
  | "coming"
  // A checkout's app's contact sheet (dev/Scenarios.tsx), never in a package's.
  | "scenarios";
/** Where on a screen to land, such as the profile a pencil edits. */
/** `settings`: `defaults` opens the user's defaults; `route`, the proxy's row; `about`, About; `encoders`, Converting video; `site_key.<site>`, that site's own key's row. */
/** `coming`: the id of the coming entry (view/coming.ts) whose page shows. */
export type At = {
  readonly profile?: string;
  readonly coming?: string;
  /** With `coming`: the page opens with its vote's question showing. */
  readonly ask?: boolean;
  readonly settings?: SettingsAt;
};
/** Where Settings opens: see `At.settings`. */
export type SettingsAt = "defaults" | "route" | "about" | "encoders" | `site_key.${string}`;
export const GoCtx = createContext<(s: Screen, at?: At) => void>(() => {});
/** Shows another of the window's screens, at `at` when given. */
export const useGo = () => useContext(GoCtx);

/**
 * The feedback form in the side pane: `open` while it shows, `show`
 * opens it beside whatever screen is up, and `offered` says whether this
 * core takes feedback at all, as the sidebar's Feedback does. It is the
 * window's own, so the actions that mean it, such as the ask's Send
 * feedback, reach it here.
 */
export const FeedbackCtx = createContext<{
  readonly open: boolean;
  readonly show: () => void;
  readonly offered: boolean;
}>({
  open: false,
  show: () => {},
  offered: false,
});
export const useFeedbackPane = () => useContext(FeedbackCtx);

/**
 * The import's question after old Arroxy in the side pane: `open` while it
 * shows, `show` opens it beside the queue, as its notice's Choose does.
 */
export const ImportPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useImportPane = () => useContext(ImportPaneCtx);

/** The steps of going back to old Arroxy in the side pane, which About opens. */
export const GoBackPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useGoBackPane = () => useContext(GoBackPaneCtx);

/** What's new in the side pane, which the release-notes action opens beside any screen. */
export const NotesPaneCtx = createContext<{ readonly open: boolean; readonly show: () => void }>({
  open: false,
  show: () => {},
});
export const useNotesPane = () => useContext(NotesPaneCtx);
