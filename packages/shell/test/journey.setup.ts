// The shell journeys' one setup: the renderer built once into the folder the
// unpackaged shell serves it from (`packages/renderer/dist`, which main.ts
// names).
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { apart } from "@arroxy/dev/apart";

export const buildRenderer = async (): Promise<void> => {
  const root = fileURLToPath(new URL("../../renderer", import.meta.url));
  await build({ root, configFile: `${root}/vite.config.ts`, logLevel: "silent" });
};

export default () => apart(import.meta.url, "buildRenderer");
