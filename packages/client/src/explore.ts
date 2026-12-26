// Explore, the desktop app's built-in browser, as the shell's preload hands
// it to the renderer's window (`arroxyShell.explore`, packages/shell/src/
// preload.cjs, answered by packages/shell/src/explore.ts). This is the
// bridge between the shell and its own window, never the contract: nothing
// here reaches the core. No Electron in it, so the renderer can import it.
// What the page sends the shell (`place`, `do`, `toasts`) is a schema, so
// the shell decodes it before acting, as it does anything from a page.
import { Schema } from "effect";
import { AccentHue, Contrast, Glass, TextSize, ThemeId } from "@arroxy/contract/values";

/**
 * Why Explore shows no page, or not the page asked for, and what fixes it:
 * `proxy_settings` opens the proxy's setting, `reload` loads the page again.
 */
export type ExploreProblem =
  // The route setting names a proxy Explore can't read.
  | { readonly code: "proxy_unreadable"; readonly fix: "proxy_settings" }
  // A SOCKS proxy with an account, which Explore can't sign in to.
  | { readonly code: "proxy_socks_account"; readonly fix: "proxy_settings" }
  // The page didn't load: no internet, or another reason.
  | { readonly code: "offline" | "load_failed"; readonly fix: "reload" }
  // The page didn't load, and loading it again won't help: no site has
  // its address, or the browser refused its certificate.
  | { readonly code: "no_site" | "certificate" }
  // The page's process ended.
  | { readonly code: "crashed"; readonly fix: "reload" }
  // The ad blocker's lists couldn't be fetched, so nothing is blocked; the
  // shell tries again by itself.
  | { readonly code: "ad_lists_failed" };

/** The sizes Explore's Larger and Smaller step through, in percent: Chrome's own, so they feel as in a browser. */
const zoomSteps = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
/** The smallest and the largest size Explore shows a page at, in percent. */
export const zoomEnds = { least: zoomSteps[0]!, most: zoomSteps.at(-1)! };
/** `percent` as a size Explore can show: whole, and between its ends. */
export const zoomOf = (percent: number) =>
  Math.min(zoomEnds.most, Math.max(zoomEnds.least, Math.round(percent)));
/** The next step up or down from `zoom`, which may lie between two; at an end, that end. */
export const zoomStep = (zoom: number, by: -1 | 1) =>
  (by > 0 ? zoomSteps.find((z) => z > zoom) : zoomSteps.findLast((z) => z < zoom)) ?? zoomOf(zoom);

/** An action done at a site where the person is signed in already. */
export type AccessAction = typeof AccessAction.Type;
const AccessAction = Schema.Literals(["get_access", "confirm_at_site"]);

/** Explore's page, as the toolbar shows it. */
export type ExploreState = {
  /**
   * The page's address, and what Download takes; "" until it has opened
   * somewhere.  One the person asked the window for, such as an address typed
   * or Back, counts from the moment they ask, while the page before it still
   * shows; a link on the page counts once it opens.
   */
  readonly url: string;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly loading: boolean;
  /**
   * Whether ads are blocked: `starting` until the lists of them are here, and
   * `failed` while they can't be fetched, when nothing is blocked. The shell
   * tries again by itself.
   */
  readonly adBlock: "off" | "starting" | "on" | "failed";
  /** Page zoom, in percent. */
  readonly pageZoom: number;
  /** The site a sign-in action opened Explore for, until it signs in. */
  readonly signingIn?: string | undefined;
  /** What the person came to that site to do, where it isn't signing in. */
  readonly signInAction?: AccessAction | undefined;
  /** The download they came from, by its ref's id, where one sent them. */
  readonly signInTask?: string | undefined;
  readonly problem?: ExploreProblem | undefined;
  /**
   * A download the page began with no click or key of the person's in it just
   * before, which waits for their word (`answerDownload`).  More of them wait
   * behind it.
   */
  readonly asks?: ExploreAsk | undefined;
};

/**
 * A download a page asks for: the page's site, or the file's where the page is
 * gone, and the name its file would have.
 */
export type ExploreAsk = { readonly id: number; readonly site: string; readonly name: string };

/** A cookie by what names it in a jar. */
export const ExploreCookieId = Schema.Struct({
  name: Schema.String,
  domain: Schema.String,
  path: Schema.String,
});
export type ExploreCookieId = typeof ExploreCookieId.Type;

/**
 * A cookie in Explore's session as the list shows it: never its value.
 * `domain` is as the jar holds it, a leading dot meaning every subdomain;
 * `expires` is an ISO time, absent for a session cookie.
 */
export type ExploreCookie = ExploreCookieId & {
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly expires?: string | undefined;
};

export const ExploreVerb = Schema.Union([
  Schema.TaggedStruct("go", { url: Schema.String }),
  Schema.TaggedStruct("back", {}),
  Schema.TaggedStruct("forward", {}),
  Schema.TaggedStruct("reload", {}),
  /** The person is done signing in, or gave up; the page stays. */
  Schema.TaggedStruct("endSignIn", {}),
  Schema.TaggedStruct("adBlock", { on: Schema.Boolean }),
  /** In percent, taken as `zoomOf` gives it. */
  Schema.TaggedStruct("pageZoom", { pageZoom: Schema.Finite }),
  /**
   * A sign-in action's page (`sign_in`, `sign_in_other_account`,
   * `get_access`, `confirm_at_site`): its `params.page`, for its
   * `params.site`.  `clear`: the action's `params.clear`, the hosts whose
   * cookies Explore removes first, so it can sign in as another account.
   * `action`: which of them it is, where it isn't a sign-in; `task`, the
   * download whose fix it is.
   */
  Schema.TaggedStruct("signIn", {
    page: Schema.String,
    site: Schema.String,
    clear: Schema.optionalKey(Schema.Array(Schema.String)),
    action: Schema.optionalKey(AccessAction),
    task: Schema.optionalKey(Schema.String),
  }),
  /** The person's word on what a page asks to download (`asks`), by its id. */
  Schema.TaggedStruct("answerDownload", { id: Schema.Finite, take: Schema.Boolean }),
  /**
   * Hands Explore's cookies to the core now, settling once they are there,
   * so an add sent right after goes out with a sign-in just made.
   */
  Schema.TaggedStruct("push", {}),
  /**
   * Closes Explore's pages and removes everything its session holds, the
   * cookies, storage and cache, and the address it was at; the push that
   * follows empties the core's copy of its cookies.
   */
  Schema.TaggedStruct("clearData", {}),
  /** Removes these cookies from Explore's session, the core's copy following by the push. */
  Schema.TaggedStruct("removeCookies", { cookies: Schema.Array(ExploreCookieId) }),
]);
export type ExploreVerb = typeof ExploreVerb.Type;

/** A rectangle of the window, in its CSS pixels (as the page's layout measures them). */
export const Bounds = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type Bounds = typeof Bounds.Type;

/**
 * Where Explore's page is.
 * - `show`: over `bounds`, playing. The first time, the page opens where
 *   it was asked to go, else where it last was, else at `home`. `whole`:
 *   the page is laid out this wide, and what of it goes past `bounds` isn't
 *   seen, as while Downloads stands over it.
 * - `cover`: something the window draws is over the page, which a native
 *   page would hide: the page hides, its sound playing on, while the
 *   window shows `shot`'s picture of it in its place.
 * - `leave`: the Explore screen isn't shown: the page hides and is muted.
 */
export const ExplorePlace = Schema.Union([
  Schema.TaggedStruct("show", {
    bounds: Bounds,
    home: Schema.String,
    whole: Schema.optionalKey(Schema.Finite),
  }),
  Schema.TaggedStruct("cover", {}),
  Schema.TaggedStruct("leave", {}),
]);
export type ExplorePlace = typeof ExplorePlace.Type;

/**
 * A toast as the window has worded it, for the layer the shell lays over
 * Explore's page to show: its headline, the reasons beneath it, each with
 * what it is about, and its buttons, Show and Undo first, each named by an `id`
 * the window knows it by. It shows until `until` (ms since the epoch), the
 * one time the window keeps for it wherever it shows, longer while the
 * pointer is on it, as the window's own toasts do.
 */
export const ExploreToast = Schema.Struct({
  id: Schema.Finite,
  text: Schema.String,
  lines: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      names: Schema.optionalKey(Schema.String),
      about: Schema.optionalKey(Schema.String),
    }),
  ),
  buttons: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
  until: Schema.Finite,
});
export type ExploreToast = typeof ExploreToast.Type;

/**
 * The toasts to show over Explore's page while it shows, newest last, none
 * hiding the layer. `bounds`: where their stack may sit, in the window's
 * CSS pixels: it lies on `bounds`' bottom edge and grows up from it as
 * tall as its toasts need, never past `bounds`. `look`: the window's
 * colours, font, text size, direction and `zoom` (percent), and its words for the
 * stack (`label`) and for a toast's close button (`close`).
 */
export const ExploreToasts = Schema.Struct({
  items: Schema.Array(ExploreToast),
  bounds: Bounds,
  look: Schema.Struct({
    theme: Schema.Literals(["system", "light", "dark"]),
    lightTheme: ThemeId.strict,
    darkTheme: ThemeId.strict,
    contrast: Contrast.strict,
    accent: Schema.optionalKey(AccentHue),
    glass: Glass.strict,
    font: Schema.optionalKey(Schema.String),
    textSize: TextSize,
    dir: Schema.Literals(["ltr", "rtl"]),
    zoom: Schema.Finite,
    label: Schema.String,
    close: Schema.String,
  }),
});
export type ExploreToasts = typeof ExploreToasts.Type;

/**
 * What became of a toast over Explore's page: a button of it was pressed,
 * by its `id`, or it went, by its close button, a swipe or its time.
 */
export const ExploreToastEvent = Schema.Union([
  Schema.TaggedStruct("press", { toast: Schema.Finite, button: Schema.String }),
  Schema.TaggedStruct("dismissed", { toast: Schema.Finite }),
]);
export type ExploreToastEvent = typeof ExploreToastEvent.Type;

/**
 * The preload the shell gives the toast layer's own page, which shows
 * what `on` hands it and tells the shell what became of each toast and how
 * tall its stack is, in its CSS pixels, so the shell sizes the layer to it.
 * `focus` hears the toasts' shortcut pressed in the window or the page
 * (Alt+T, as the window's own toasts take it), once the shell has given the
 * layer the keyboard; `leave` gives the keyboard back to the window, as
 * Escape in the toasts does. Each `on`-like member answers a function that
 * stops listening.
 */
export type ToastLayerBridge = {
  readonly on: (f: (t: ExploreToasts) => void) => () => void;
  readonly tell: (e: ExploreToastEvent) => void;
  readonly height: (h: number) => void;
  readonly focus: (f: () => void) => () => void;
  readonly leave: () => void;
};

/** The preload's `arroxyShell.explore`. */
export type ExploreBridge = {
  readonly state: () => Promise<ExploreState>;
  readonly place: (p: ExplorePlace) => Promise<void>;
  /** A picture of the page as it shows now, as a data URL; undefined with no page. */
  readonly shot: () => Promise<string | undefined>;
  /** Settles once the shell has done it. */
  readonly do: (v: ExploreVerb) => Promise<void>;
  /** The cookies in Explore's session, without their values. */
  readonly cookies: () => Promise<ReadonlyArray<ExploreCookie>>;
  /** Calls `f` with each new state; answers a function that stops it. */
  readonly on: (f: (s: ExploreState) => void) => () => void;
  /**
   * Shows these toasts over the page, drawn above it while it shows, so it
   * plays on; the window shows its toasts itself while the page doesn't.
   */
  readonly toasts: (t: ExploreToasts) => Promise<void>;
  /** Calls `f` with what becomes of each toast `toasts` showed; answers a function that stops it. */
  readonly onToast: (f: (e: ExploreToastEvent) => void) => () => void;
  /**
   * Calls `f` with each `add` call the person began on the page itself while it
   * shows in the window, such as its link's own menu, for the window to send
   * and show; answers a function that stops it.  One begun elsewhere, as in a
   * site's own window, the shell sends and tells in a notification.
   */
  readonly onAdd: (f: (call: unknown) => void) => () => void;
};
