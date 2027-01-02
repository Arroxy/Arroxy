// The extension's pages that are more than the button: its own windows, by
// the first word of their address, and the menu and the card in a page,
// whose address is a one-time key and which the background tells what they are.

import { themeColours } from "@arroxy/client/themes";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { openLine } from "../frame/line.ts";
import type { FrameKind, OwnKind } from "../kinds.ts";
import { loadWords } from "../words.ts";
import { Card } from "./Card.tsx";
import { First } from "./First.tsx";
import { Hide, Menu } from "./Menu.tsx";
import { Popup } from "./Popup.tsx";
import { connect, told, useTold } from "./store.ts";
import { Window } from "./Window.tsx";
import "./view.css";

const sheet = new CSSStyleSheet();
document.adoptedStyleSheets = [sheet];
const paint = (dark: boolean) => {
  const all = Object.entries(themeColours("arroxy", dark ? "dark" : "light"))
    .map(([name, value]) => `--${name}:${value};`)
    .join("");
  sheet.replaceSync(`:root{${all}}`);
  document.documentElement.classList.toggle("dark", dark);
};
const system = matchMedia("(prefers-color-scheme: dark)");

const views = { popup: Popup, window: Window, first: First, menu: Menu, hide: Hide, card: Card };
type Shown = Exclude<OwnKind | FrameKind, "button">;
const word = location.search.slice(1);
const own = (["popup", "window", "first"] as const).find((k) => k === word);
const key = location.hash.slice(1);

function View() {
  const kind = useTold("kind") as Shown | undefined;
  const is: Shown | undefined = own ?? kind;
  const theirs = useTold("dark");
  const [dark, setDark] = useState(system.matches);
  useEffect(() => {
    const change = () => setDark(system.matches);
    system.addEventListener("change", change);
    return () => system.removeEventListener("change", change);
  }, []);
  // In a page it goes by the page, in a window of ours by the system.
  const now = own ? dark : (theirs ?? dark);
  useEffect(() => paint(now), [now]);
  useEffect(() => {
    if (is) document.documentElement.dataset["view"] = is;
  }, [is]);
  if (!is) return null;
  const Is = views[is];
  return <Is />;
}

paint(system.matches);
if (own) document.documentElement.dataset["view"] = own;
// The key is for this frame alone, and only once; a window's own says what it lists and may be loaded again.
else history.replaceState(null, "", location.pathname);
const words = loadWords();
const line = openLine(own ?? "frame", key, (all, news) => void words.then(() => told(all, news)));
connect(line);
void words.then(() => createRoot(document.getElementById("root")!).render(<View />));
