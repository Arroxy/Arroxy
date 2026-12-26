// The window's screens, and how a screen shows another one.
import { createContext, useContext } from "react";
import type { Action, Result } from "@/store";
import type { LineId } from "./siteProfile";

export type Screen =
  | "queue"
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
/** `settings`: `about` and `updates`, the pages that hold them; `route`, the proxy's row; `encoders`, the row that converts on the graphics card; `asks.vote`, the switch of a vote's question; `links`, Profiles for links; `site_key.<site>`, that site's own key's row. */
/** `coming`: the id of the coming entry (view/coming.ts) whose page shows. */
export type At = {
  readonly profile?: string;
  readonly coming?: string;
  /** With `coming`: the page opens with its vote's question showing. */
  readonly ask?: boolean;
  readonly settings?: SettingsAt;
  /** With `settings: "links"`: the lines of Profiles for links it marks. */
  readonly lines?: ReadonlyArray<LineId>;
  /** With `settings: "links"`: the profile whose page led there, which the page leads back to. */
  readonly from?: string;
  /** With `queue`: the download whose details open, such as the copy Watch's Already in Downloads shows. */
  readonly task?: string;
  /** With `task`: its details open on the field for a new link. */
  readonly newLink?: true;
  /** With `task`: its details open on that tab. */
  readonly tab?: "transcript";
  /** With `task`: its details open on that row of its choices. */
  readonly row?: ChoicesRow;
  /** With `signIns`: the site whose row shows, as a sign-in's Sign in on Sites names it. */
  readonly site?: string;
  /** With `signIns`: Sign in to a site… opens, as Choose sites does. */
  readonly search?: boolean;
};
/** Where Settings opens: see `At.settings`. */
export type SettingsAt =
  | "route"
  | "about"
  | "asks.vote"
  | "encoders"
  | "links"
  | "updates"
  | `site_key.${string}`;
/** The rows of a download's choices that an action asking for a value leads to. */
export type ChoicesRow = "speedLimit" | "startTime";
export const GoCtx = createContext<(s: Screen, at?: At) => void>(() => {});
/** Shows another of the window's screens, at `at` when given. */
export const useGo = () => useContext(GoCtx);
/** The screen that is up, whatever pane or panel stands beside it. */
export const ScreenCtx = createContext<Screen>("queue");

/**
 * The feedback form in the side pane: `open` while it shows, `show`
 * opens it beside whatever screen is up, about the failed download with
 * that task id when given, and `offered` says whether this
 * core takes feedback at all, as the sidebar's Feedback does. It is the
 * window's own, so the actions that mean it, such as the ask's Send
 * feedback, reach it here.
 */
export const FeedbackCtx = createContext<{
  readonly open: boolean;
  readonly show: (about?: string) => void;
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

/**
 * An action that asks in the side pane (screens/actions) beside any screen:
 * one on a downloaded file, with the result it acts on, both as the row's
 * menu read them, the pane following the result from there; or, with no
 * result, Limit speed… on several downloads.
 */
export type ActionShown = { readonly action: Action; readonly result?: Result };
/** What tells one shown action from another, so a new one opens fresh. */
export const shownKey = (a: ActionShown) =>
  `${a.result?.ref.id ?? JSON.stringify(a.action.call)} ${a.action.code}`;
export const ActionPaneCtx = createContext<{
  readonly shown: ActionShown | undefined;
  readonly show: (a: ActionShown) => void;
}>({ shown: undefined, show: () => {} });
export const useActionPane = () => useContext(ActionPaneCtx);
