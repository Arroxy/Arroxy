// The window a site opens from Explore, such as its "sign in with" one.  It
// is Arroxy's own: framed, its address in its title, on the screen and never
// above other apps.  Of what the page asks for its window, only a size and a
// place are read, as wishes.
import { BrowserWindow, screen } from "electron";
import type {
  BrowserWindowConstructorOptions,
  Rectangle,
  WebContents,
  WebPreferences,
} from "electron";

// The least a popup is, so its address and what it asks can be read, and what
// it is where the page says nothing that can be read.
const least = { width: 400, height: 300 };
const usual = { width: 800, height: 600 };
// The longest site a title shows whole: a title too long for its window is
// cut at its end, and an address says who it is at its end.
const longest = 40;

const whole = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : undefined);
const between = (n: number, low: number, high: number) =>
  Math.round(Math.max(low, Math.min(n, high)));

/**
 * Where a popup stands: as large and where the page `wants`, within `area`,
 * the screen's own part for windows; in the middle of `opener` without a place.
 */
export const popupBounds = (
  wants: { readonly [k in keyof Rectangle]?: unknown },
  opener: Rectangle,
  area: Rectangle,
): Rectangle => {
  const side = (of: "width" | "height") =>
    between(
      whole(wants[of]) ?? usual[of],
      Math.min(least[of], area[of]),
      // Never the whole screen, which would pass for the computer's own.
      Math.round(area[of] * 0.9),
    );
  const [width, height] = [side("width"), side("height")];
  const at = (of: "x" | "y", size: number, room: "width" | "height") =>
    between(
      whole(wants[of]) ?? opener[of] + (opener[room] - size) / 2,
      area[of],
      area[of] + area[room] - size,
    );
  return { x: at("x", width, "width"), y: at("y", height, "height"), width, height };
};

/** What a popup's title says of the page at `url`: its site, with its scheme unless it is https. */
export const popupTitle = (url: string) => {
  const u = URL.parse(url);
  if (u === null || u.host === "") return url === "" ? "about:blank" : url.slice(0, longest);
  const host = u.host.length > longest ? `…${u.host.slice(-longest)}` : u.host;
  return u.protocol === "https:" ? host : `${u.protocol}//${host}`;
};

/**
 * What a popup's page may do, at Explore's zoom (1 is 100%).  Every preference
 * is set here.
 */
export const popupPreferences = (zoomFactor: number) =>
  ({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
    javascript: true,
    zoomFactor,
    // A page in full screen fills its window, whose title goes on saying its address.
    disableHtmlFullscreenWindowResize: true,
  }) satisfies WebPreferences;

/** Opens the window for the page Electron made (`asked`), over the one `opener` is in. */
export const popupWindow = (
  asked: BrowserWindowConstructorOptions,
  opener: BrowserWindow | undefined,
) => {
  const { webContents: page } = asked as { readonly webContents: WebContents };
  const wants = asked as Readonly<Record<string, unknown>>;
  const over = opener?.getBounds() ?? screen.getPrimaryDisplay().workArea;
  const area = screen.getDisplayMatching(over).workArea;
  const window = new BrowserWindow({
    ...popupBounds(
      {
        // `width` is Electron's own where the page names only the inside's.
        width: wants.innerWidth ?? wants.width,
        height: wants.innerHeight ?? wants.height,
        x: wants.x,
        y: wants.y,
      },
      over,
      area,
    ),
    minWidth: Math.min(least.width, area.width),
    minHeight: Math.min(least.height, area.height),
    title: popupTitle(page.getURL()),
    autoHideMenuBar: true,
    // Electron's own name for a window on a page that is there already.
    ...({ webContents: page } as object),
    ...(asked.webPreferences === undefined ? {} : { webPreferences: asked.webPreferences }),
  });
  // The page's own title could say it is another site.
  window.on("page-title-updated", (e) => e.preventDefault());
  page.on("did-navigate", (_e, url) => window.setTitle(popupTitle(url)));
  // The page moves or sizes its window by itself: a wish too.
  page.on("content-bounds-updated", (e, to) => {
    e.preventDefault();
    const now = window.getBounds();
    window.setBounds(popupBounds(to, now, screen.getDisplayMatching(now).workArea));
  });
  return page;
};
