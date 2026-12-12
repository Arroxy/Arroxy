// The shell journeys' one setup: the renderer built once into the folder the
// unpackaged shell serves it from (`packages/renderer/dist`, which main.ts
// names).
import { fileURLToPath } from "node:url";
import { build } from "vite";

export default async function setup() {
  const root = fileURLToPath(new URL("../../renderer", import.meta.url));
  await build({ root, configFile: `${root}/vite.config.ts`, logLevel: "silent" });
}
