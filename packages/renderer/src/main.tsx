import { StrictMode } from "react";
import { CrashGuard, crashOf } from "@/components/crash-guard";
import { reportCrash } from "@/store";
import { createRoot } from "react-dom/client";
import "./index.css";
import { TopBarPlace } from "@/components/top-bar";
import { App } from "./App";
import { copiesUnmarked } from "./lib/direction";
import { showLanguage } from "./lib/i18n";
import { bridge } from "./live/bridge";
import { graphicsFrom } from "./view/graphics";
import { paintText } from "./view/text";
import { lastShown, paintColours } from "./view/theme";
import { markOverlay } from "./view/topRow";
import { paintZoom } from "./view/zoom";

// Before the first paint, so nothing fades from light into dark or jumps to
// another size. Until the core answers, the window keeps this look; then it
// follows the core's.
const shown = lastShown();
graphicsFrom(bridge()?.noGraphics);
paintColours(shown)();
paintText(shown);
paintZoom(shown.zoom);
markOverlay();
copiesUnmarked(document);

// What fails outside drawing, in a handler or a promise no one awaited,
// reaches the core's diagnostics too, as a guard's crash does.
addEventListener("error", (e) => void reportCrash(crashOf(e.error ?? e.message, "window")));
addEventListener("unhandledrejection", (e) => void reportCrash(crashOf(e.reason, "promise")));

// The first paint waits for the kept language's words too, so a window in
// another language doesn't start in English and turn, or flip its direction.
void showLanguage(shown.language).finally(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {/* The last resort, for what fails outside every part's own guard. */}
      <CrashGuard part="root" feedback={false}>
        <TopBarPlace>
          <App />
        </TopBarPlace>
      </CrashGuard>
    </StrictMode>,
  ),
);
