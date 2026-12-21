import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { corePath } from "./dev/core.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), corePath()],
  // Functions keep their names in the build, so a crash's stacks in the
  // diagnostics say where it failed; the source is public, so they leak
  // nothing.  It costs about 200 KB of the bundle (11%), read from disk on
  // a computer and cached after the first load on a phone.
  // `toasts.html` is the page of the layer the desktop app shows the
  // window's toasts in over Explore's page (src/toastLayer.tsx).
  build: {
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        toasts: fileURLToPath(new URL("./toasts.html", import.meta.url)),
      },
      output: { keepNames: true },
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
