// The page of the layer the desktop app lays over Explore's page to show the
// window's toasts there (packages/shell/src/toastLayer.ts), through its own
// preload (`ToastLayerBridge`, packages/client/src/explore.ts): the toasts as
// the window worded them, drawn by the window's own Toaster and toast parts,
// so they look as its toasts do, on a see-through page. It tells the shell
// each button pressed and each toast that went by itself or by the user,
// never one the window took away, and how tall the stack is, which the shell
// sizes the layer to, since the layer takes every click on it.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { toast as showToast } from "sonner";
import type { ExploreToast, ExploreToasts, ToastLayerBridge } from "@arroxy/client/explore";
import { LAYER_PAD, ToastButtonRow, ToastLines } from "@/components/toast-parts";
import { Toaster } from "@/components/ui/sonner";
import { paintText } from "./view/text";
import { paintColours } from "./view/theme";
import { paintZoom } from "./view/zoom";
import "./index.css";

const bridge = (globalThis as { toastLayer?: ToastLayerBridge }).toastLayer;

// What Sonner is given for `t`; `duration` the one it was first given, as
// a later one would start its time again.
const give = (t: ExploreToast, duration: number, bridge: ToastLayerBridge, gone: () => void) =>
  showToast(t.text, {
    id: t.id,
    description: t.lines.length ? <ToastLines lines={t.lines} /> : undefined,
    duration,
    closeButton: true,
    action: t.buttons.length ? (
      <ToastButtonRow
        buttons={t.buttons}
        press={(button) => {
          bridge.tell({ _tag: "press", toast: t.id, button });
          showToast.dismiss(t.id);
        }}
      />
    ) : undefined,
    onDismiss: gone,
    onAutoClose: gone,
  });

function Layer({ bridge }: { bridge: ToastLayerBridge }) {
  const [shown, setShown] = useState<ExploreToasts>();
  useEffect(() => bridge.on(setShown), [bridge]);
  const look = shown?.look;
  useEffect(() => {
    if (look === undefined) return;
    document.documentElement.dir = look.dir;
    paintText({ font: look.font, textSize: look.textSize });
    paintZoom(look.zoom);
    return paintColours({ ...look, accent: look.accent }, { bare: true });
  }, [look]);
  // Each toast Sonner has, as last given, with the time it was first given.
  const [given] = useState(() => new Map<number, { key: string; duration: number }>());
  useEffect(() => {
    const items = shown?.items ?? [];
    const ids = new Set(items.map((t) => t.id));
    // One the window took away goes without a word back.
    for (const id of given.keys())
      if (!ids.has(id)) {
        given.delete(id);
        showToast.dismiss(id);
      }
    for (const t of items) {
      const key = JSON.stringify([t.text, t.lines, t.buttons]);
      const had = given.get(t.id);
      if (had?.key === key) continue;
      const duration = had?.duration ?? Math.max(1000, t.until - Date.now());
      given.set(t.id, { key, duration });
      give(t, duration, bridge, () => {
        if (!given.delete(t.id)) return;
        bridge.tell({ _tag: "dismissed", toast: t.id });
      });
    }
  }, [shown, given, bridge]);
  // The keyboard, when the shell gives it: Sonner's own shortcut focuses
  // the toasts; Escape there gives it back.
  useEffect(
    () =>
      bridge.focus(() =>
        document.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, code: "KeyT" })),
      ),
    [bridge],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.code === "Escape" && bridge.leave();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [bridge]);
  // The stack's height from the layer's foot, as drawn now, a hover's
  // spread included: measured each frame while the layer lives, told when it
  // changes.
  useEffect(() => {
    let frame = 0;
    let told = -1;
    const measure = () => {
      const toasts = document.querySelectorAll("[data-sonner-toast]");
      const top = Math.min(...[...toasts].map((e) => e.getBoundingClientRect().top));
      const h = toasts.length === 0 ? 0 : Math.ceil(innerHeight - top + LAYER_PAD);
      if (h !== told) bridge.height((told = h));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [bridge]);
  if (look === undefined) return null;
  const start = look.dir === "rtl" ? "right" : "left";
  const end = look.dir === "rtl" ? "left" : "right";
  const pad = `${LAYER_PAD}px`;
  const place = { [start]: pad, [end]: pad, bottom: pad };
  return (
    <Toaster
      theme={look.theme}
      position={start === "left" ? "bottom-left" : "bottom-right"}
      offset={place}
      mobileOffset={place}
      dir={look.dir}
      containerAriaLabel={look.label}
      toastOptions={{ closeButtonAriaLabel: look.close }}
    />
  );
}

// See-through, over the page beneath.
document.documentElement.style.background = "transparent";
document.body.style.background = "transparent";
if (bridge !== undefined)
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Layer bridge={bridge} />
    </StrictMode>,
  );
