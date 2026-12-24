// Whether a graphics card draws the windows, asked of what Chromium really
// said on each kind of computer (fixtures/chromium-graphics.json).
import * as fs from "node:fs";
import { expect, it, onTestFinished, vi } from "vitest";
import { graphicsOf, type GraphicsOf } from "../src/graphics.ts";

interface Said {
  readonly status: Electron.GPUFeatureStatus;
  readonly info?: unknown;
  readonly refused?: string;
}
const { computers } = JSON.parse(
  fs.readFileSync(new URL("./fixtures/chromium-graphics.json", import.meta.url), "utf8"),
) as { readonly computers: Readonly<Record<string, Said>> };

// `late`: Chromium says that it has looked only after the app stopped waiting for it, so its report alone decides.
const asked = (said: Said, late: boolean) => {
  const app: GraphicsOf = {
    once: (_, f) => (late ? undefined : f()),
    getGPUFeatureStatus: () => said.status,
    getGPUInfo: () =>
      said.refused === undefined
        ? Promise.resolve(said.info)
        : Promise.reject(new Error(said.refused)),
  };
  return graphicsOf(app, Promise.resolve())();
};

it.each([
  ["in time", false],
  ["late", true],
])(
  "a computer whose processor draws its windows gets no glass and no moving sky, and one with a graphics card may have both, when Chromium looks %s",
  async (_, late) => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const drawn = Promise.all(
      Object.entries(computers).map(async ([name, said]) => [
        name,
        (await asked(said, late)) === undefined,
      ]),
    );
    await vi.runAllTimersAsync();
    expect(Object.fromEntries(await drawn)).toEqual({
      "a virtual Mac that draws with its host's card": true,
      "a virtual Windows with no card": false,
      "a virtual Linux with no card": false,
    });
  },
);
