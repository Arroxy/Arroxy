// Whether a graphics card draws the app's windows, as Chromium reports it.
// Where the processor draws them instead, as on a virtual machine or with a
// broken driver, a moving sky or blurred glass would take the whole computer,
// so the window asks this first (the renderer's view/graphics.ts).

import type { App } from "electron";
import { isSoftwareRenderer } from "@arroxy/client/graphics";

/** What the app is read for, as Electron's `App` gives it. */
export type GraphicsOf = Pick<App, "getGPUFeatureStatus" | "getGPUInfo"> & {
  readonly once: (event: "gpu-info-update", f: () => void) => unknown;
};

/** The parts of a window's drawing that must be the card's for glass and a sky. */
const NEEDED = ["webgl", "gpu_compositing", "rasterization"] as const;
/** How long from ready to wait for Chromium's own answer: until it comes, the status is only its startup defaults. */
const ANSWER_MS = 2_500;
/** And for the whole answer: a driver may never finish its report. */
const LAST_MS = 6_000;

const object = (v: unknown) =>
  (typeof v === "object" && v !== null ? v : {}) as { readonly [key: string]: unknown };
const named = (v: unknown): ReadonlyArray<string> => (typeof v === "string" && v !== "" ? [v] : []);

/** The software or virtual renderer that draws, by Chromium's GPU report; undefined when a card does. */
const softwareIn = (info: unknown): string | undefined => {
  const aux = object(object(info)["auxAttributes"]);
  const drawing = ["glImplementationParts", "skiaBackendType"].flatMap((k) => named(aux[k]));
  const found = object(info)["gpuDevice"];
  const devices = (Array.isArray(found) ? found : []).map((d) => ({
    active: object(d)["active"] === true,
    name: named(object(d)["deviceString"])[0] ?? "",
  }));
  const software = devices.filter((d) => isSoftwareRenderer(d.name));
  // A computer with a card may list a software device beside it, which draws only when it is the active one.
  const card = devices.some((d) => d.name !== "" && !isSoftwareRenderer(d.name));
  return (
    drawing.find(isSoftwareRenderer) ??
    (aux["softwareRendering"] === true ? "software rendering" : undefined) ??
    software.find((d) => d.active || !card)?.name
  );
};

/**
 * Listens from the app's start, before it is ready, since Chromium may
 * answer sooner; answers a question that first asks Chromium when it is
 * itself first asked, as a window that is never glass never does, and
 * settles at most `LAST_MS` after: what draws the windows in a card's place, or what is off;
 * undefined when a card does, or it isn't known by then, which leaves it to
 * the window's own look.
 */
export const graphicsOf = (app: GraphicsOf, ready: Promise<unknown>) => {
  const answered = new Promise<true>((ok) => app.once("gpu-info-update", () => ok(true)));
  const after = <A>(ms: number, a: A) =>
    ready.then(() => new Promise<A>((ok) => setTimeout(() => ok(a), ms).unref()));
  const found = () =>
    Promise.race([answered, after(ANSWER_MS, false)]).then(async (known) => {
      if (known) {
        const status = object(app.getGPUFeatureStatus());
        const off = NEEDED.find(
          (n) => typeof status[n] === "string" && !String(status[n]).startsWith("enabled"),
        );
        if (off !== undefined) return `${off}: ${String(status[off])}`;
      }
      try {
        return softwareIn(await app.getGPUInfo("complete"));
      } catch (e) {
        // Chromium refuses the report where no card is there or it stopped using it.
        return e instanceof Error ? e.message : String(e);
      }
    });
  let why: Promise<string | undefined> | undefined;
  return () => (why ??= Promise.race([found(), after(LAST_MS, undefined)]));
};
