// The window's buttons over Arroxy's top row (DESIGN.md, One bar), as the
// system is told to draw them. The system's own drawing, and that the page
// leaves them their room, is app.journey.test.ts's.
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const system = vi.hoisted(() => ({
  shouldUseDarkColors: false,
  inForcedColorsMode: false,
  updated: () => {},
}));
vi.mock("electron", () => ({
  nativeTheme: Object.assign(system, {
    on: (_: string, f: () => void) => (system.updated = f),
    off: () => {},
  }),
  systemPreferences: { getColor: () => "#ffff00" },
}));

const { PAGE, windowButtons } = await import("../src/buttons.ts");

beforeEach(() => Object.assign(system, { shouldUseDarkColors: false, inForcedColorsMode: false }));

/** A window that keeps what it was last told to draw. */
const opened = (platform: NodeJS.Platform) => {
  const buttons = windowButtons(platform);
  const drawn: { ground?: string; buttons?: Electron.TitleBarOverlayOptions } = {};
  buttons.over({
    isDestroyed: () => false,
    once: () => {},
    setBackgroundColor: (c: string) => (drawn.ground = c),
    setTitleBarOverlay: (o: Electron.TitleBarOverlayOptions) => (drawn.buttons = o),
  } as unknown as Electron.BrowserWindow);
  return { buttons, drawn };
};

it("the colours the system is given for the page are DESIGN.md's background and foreground, in light and dark", () => {
  const design = readFileSync(new URL("../../../DESIGN.md", import.meta.url), "utf8");
  // Both are greys, whose oklch lightness is the cube root of their light.
  const grey = (token: string) => {
    const l = Number(new RegExp(`^  ${token}: "oklch\\(([\\d.]+) 0 0\\)"$`, "m").exec(design)?.[1]);
    const light = l ** 3;
    const of255 = Math.round(
      255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055),
    );
    return `#${of255.toString(16).padStart(2, "0").repeat(3)}`;
  };
  expect(PAGE).toEqual({
    light: { background: grey("background"), foreground: grey("foreground") },
    dark: { background: grey("background-dark"), foreground: grey("foreground-dark") },
  });
});

it("the buttons follow the app's look and zoom while the window is open, and on Windows take a contrast theme's own text colour", () => {
  const { buttons, drawn } = opened("win32");
  system.shouldUseDarkColors = true;
  system.updated();
  expect(drawn.ground).toBe(PAGE.dark.background);
  expect(drawn.buttons).toMatchObject({ symbolColor: PAGE.dark.foreground, height: 47 });
  buttons.zoom(150);
  expect(drawn.buttons).toMatchObject({ height: 71 });
  system.inForcedColorsMode = true;
  system.updated();
  expect(drawn.buttons).toMatchObject({ symbolColor: "#ffff00" });
});

it("on macOS the window keeps its own title bar, whatever the look and zoom become", () => {
  const { buttons, drawn } = opened("darwin");
  expect(buttons.options()).toEqual({ backgroundColor: PAGE.light.background });
  buttons.zoom(150);
  system.updated();
  expect(drawn.buttons).toBeUndefined();
});
