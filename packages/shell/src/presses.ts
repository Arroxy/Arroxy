// What a person pressed in a page of Explore's, which lets the page open a
// window or, for each press, begin a download: as in other browsers, only
// just after a click, a tap or a key in it.
import { app, screen, type WebContents } from "electron";

// How long a press counts, as in Chromium.
const lasts = 5_000;
// Keys that press nothing by themselves.
const none = new Set(["Escape", "Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]);

// An address as Chromium asks a site for it.
const plain = (url: string) => {
  const u = URL.parse(url);
  if (u === null) return url;
  u.hash = "";
  return u.href;
};

/** The presses in `page`, heard from the moment this is made, so before it loads. */
export const pressesIn = (page: WebContents) => {
  // When each press was made that nothing came of yet, in the page that shows.
  let presses: ReadonlyArray<number> = [];
  // When a press was last heard in it, whatever came of it.
  let last = 0;
  // Whether Arroxy has loaded something in the page since its last press:
  // Chromium then counts the page as pressed too, so its word says nothing.
  let loaded = false;
  // The address the person asked for that Arroxy loads in the page: one they
  // typed, or one a press opened in a tab of its own.
  let wanted: string | undefined;
  // Whether a press was heard in the page that shows.  Where none was, as with
  // a screen reader's or a tap in a frame, Chromium's word is enough by itself,
  // once in the time a press counts: when it last was.
  let heard = false;
  let unheard = 0;
  const press = () => {
    last = Date.now();
    presses = [...presses, Date.now()].filter((at) => Date.now() - at <= 6 * lasts);
    loaded = false;
    heard = true;
  };
  page.on("before-mouse-event", (_e, m) => void (m.type === "mouseDown" && press()));
  page.on("before-input-event", (_e, i) => {
    if (i.type === "keyDown" && !i.isAutoRepeat && !none.has(i.key)) press();
  });
  page.on("input-event", (_e, i) => void (i.type === "gestureTap" && press()));
  // A press is for the page it was made in.
  page.on("did-navigate", () => {
    // After a load of Arroxy's own, Chromium's word may still be about the page before.
    if (loaded) unheard = Date.now();
    presses = [];
    last = 0;
    loaded = false;
    wanted = undefined;
    heard = false;
  });
  const recent = () => presses.filter((at) => Date.now() - at <= lasts);

  // A press this may not hear: a screen reader's, or a tap in a frame of
  // another site.
  const deaf = () =>
    // On Linux too, though Electron's docs leave it out: a screen reader reaches
    // a page there only while this is true.
    app.isAccessibilitySupportEnabled() ||
    screen.getAllDisplays().some((d) => d.touchSupport === "available");

  let opens = false;
  // Electron hands on Chromium's word for a new window, given once for each
  // press, in this event alone, which its types leave out.  Were the event
  // gone, no window would open.  A press heard here needs no word, which can
  // come too late: a frame of another site, such as a sign-in button, may tell
  // the page of a click before Chromium does.  The word counts where none was
  // heard, so one press never opens a second window, or one after its download.
  type Opening = (event: Electron.Event, made: WebContents, how: string, byPerson: unknown) => void;
  const events = page as unknown as { prependListener: (event: string, does: Opening) => void };
  events.prependListener("-add-new-contents", (event, _made, _how, byPerson) => {
    opens = recent().length > 0 || (byPerson === true && !loaded && Date.now() - last > lasts);
    if (opens) presses = presses.slice(0, -1);
    // Electron then drops the page it made for the window.
    else event.preventDefault();
  });
  return {
    /**
     * Told before Arroxy loads `url` in the page; `by`: whose wish it is, the
     * person's own, as an address they typed, or a page's, which opened it as
     * a tab.
     */
    loads: (url: string, by?: "person" | "page" | undefined) => {
      loaded = true;
      const press = by === "page" && recent().length > 0;
      wanted = press || by === "person" ? plain(url) : undefined;
      if (press) presses = presses.slice(0, -1);
    },
    /** Whether the page may ask for a window now; the last word, once it is made, is `opens`. */
    mayOpen: () => recent().length > 0 || deaf(),
    /** Whether the window the page is opening now comes from a press. */
    opens: () => opens,
    /**
     * Whether a download the page begins now, first asked for at `url`, is the
     * person's: at the address they asked for, or from a press, one for each.
     * `byPerson` is Chromium's word for a press, which outlasts a slow answer.
     */
    takes: (url: string, byPerson: boolean) => {
      if (wanted === plain(url)) return ((wanted = undefined), true);
      // An older press counts on Chromium's word alone.
      const used = recent()[0] ?? (byPerson && !loaded ? presses[0] : undefined);
      if (used !== undefined) {
        presses = presses.filter((at) => at !== used);
        return true;
      }
      if (heard || !byPerson || loaded || Date.now() - unheard <= lasts) return false;
      unheard = Date.now();
      return true;
    },
  };
};
