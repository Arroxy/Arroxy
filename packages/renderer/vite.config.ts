import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { corePath } from "./dev/core.ts";

// A dynamic import of JSON names its type (`with: { type: "json" }`), which
// Node requires. Vite's dev server drops that attribute from static imports
// only, and serves JSON as a JavaScript module, which the browser then
// refuses for a dynamic one, so the dev window could show no language but
// English. A build bundles the JSON and never meets it.
const jsonImport =
  /import\((\s*(["'])[^"']+\.json\2\s*),\s*\{\s*with:\s*\{\s*type:\s*(["'])json\3\s*\}\s*\}\s*\)/g;
const dynamicJson = (): Plugin => ({
  name: "arroxy:dynamic-json",
  apply: "serve",
  enforce: "pre",
  transform: (code, id) => {
    if (!/\.[cm]?[jt]sx?$/.test(id.split("?")[0]!)) return undefined;
    const bare = code.replace(jsonImport, "import($1)");
    return bare === code ? undefined : bare;
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), corePath(), dynamicJson()],
  // Functions keep their names in the build, so a crash's stacks in the
  // diagnostics say where it failed; the source is public, so they leak
  // nothing.  It costs about 200 KB of the bundle (11%), read from disk on
  // a computer and cached after the first load on a phone.
  build: { rolldownOptions: { output: { keepNames: true } } },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
