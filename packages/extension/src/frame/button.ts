// The button beside a video, a page of its own in a frame, without React: it
// has to be there as the pointer comes.

import type { Mark, Told } from "../kinds.ts";
import { loadWords, percent, profileName, t } from "../words.ts";
import { openLine } from "./line.ts";
import { watchPress } from "./press.ts";

const SVG = "http://www.w3.org/2000/svg";
type Shape = readonly [tag: string, is: { readonly [name: string]: string }];
const path = (d: string): Shape => ["path", { d }];
const circle = (is: { readonly [name: string]: string } = {}): Shape => [
  "circle",
  { cx: "12", cy: "12", r: "9", ...is },
];
const arrow = [path("M12 4v11m-5-5 5 5 5-5M5 20h14")];
const wait = [circle(), path("M12 7v5l3 2")];
const hand = [circle(), path("M12 7v6M12 16.6v.1")];
const tick = [path("m5 12.5 4.5 4.5L19 7.5")];
const ring = (share: number): ReadonlyArray<Shape> => [
  circle({ class: "way" }),
  circle({
    pathLength: "100",
    "stroke-dasharray": `${Math.max(2, Math.round(share * 100))} 100`,
    transform: "rotate(-90 12 12)",
  }),
];
const svg = (shapes: ReadonlyArray<Shape>): SVGElement => {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  for (const [tag, is] of shapes) {
    const x = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(is)) x.setAttribute(k, v);
    s.append(x);
  }
  return s;
};

interface Face {
  readonly icon: ReadonlyArray<Shape>;
  readonly words: string;
  /** What a press does, for those who can't see it. */
  readonly says: string;
}
const faceOf = (m: Mark, now: Told): Face => {
  const both = (icon: ReadonlyArray<Shape>, words: string, says = words): Face => ({
    icon,
    words,
    says,
  });
  switch (m.is) {
    case "new": {
      if (!now.given) return both(arrow, t("button.download"), t("button.saysDownload"));
      const profile = profileName(now.given);
      return both(arrow, profile, t("button.saysProfile", { profile }));
    }
    case "running": {
      if (m.finishing) return both(ring(1), t("button.finishing"), t("button.saysFinishing"));
      if (m.share === undefined)
        return both(ring(0), t("button.running"), t("button.saysRunningOnly"));
      const share = percent(m.share);
      return both(ring(m.share), share, t("button.saysRunning", { share }));
    }
    case "paused":
      return both(ring(m.share ?? 0), t("button.paused"), t("button.saysPaused"));
    case "done":
      return both(tick, t("button.done"), t("button.saysDone"));
    case "had":
      return both(tick, t("button.had"));
    case "there":
      return both(wait, t("button.had"), t("button.saysThere"));
    case "closed":
      return both(wait, t("button.closed"), t("button.saysClosed"));
    case "person":
      return both(hand, t("button.person"));
    case "failed":
      return both(hand, t("button.failed"));
    case "several":
      return both(arrow, t("button.several"));
    case "opening":
    case "looking":
    case "line":
    case "waits":
      return both(wait, t(`button.${m.is}`));
  }
};

const pill = document.getElementById("pill")!;
let counts: (e: Event) => boolean = () => false;
let drawn = "";
let shown: Mark["is"] | "choose" | undefined;
let again = 0;
let warned: ReturnType<typeof setTimeout> | undefined;
let now: Told = {};

const button = (name: string, says: string, ...inner: ReadonlyArray<Node>) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = name;
  b.title = says;
  b.setAttribute("aria-label", says);
  b.append(...inner);
  return b;
};
/** The press wasn't taken: the button had only just come to where it is. */
const oncemore = () => {
  clearTimeout(warned);
  warned = setTimeout(() => {
    warned = undefined;
    draw();
  }, 1500);
  draw();
};
const does = (b: HTMLElement, f: () => void) =>
  b.addEventListener("click", (e) => (counts(e) ? f() : e.isTrusted ? oncemore() : undefined));

const draw = () => {
  const m: Mark | undefined = now.thing === null ? undefined : now.mark;
  if (now.thing === undefined || (now.thing !== null && m === undefined)) return;
  const face: Face = m
    ? faceOf(m, now)
    : { icon: arrow, words: t("button.unsure"), says: t("button.saysDownload") };
  shown = m ? m.is : "choose";
  const words = warned === undefined ? face.words : t("button.again");
  const text = JSON.stringify([face, words, now.small]);
  if (text === drawn) return;
  drawn = text;
  const focused = document.activeElement?.className;
  const label = document.createElement("span");
  label.className = "words";
  label.textContent = words;
  const main = button("main", face.says, svg(face.icon), label);
  const more = button("more", t("button.more"), svg([path("m5 9 7 7 7-7")]));
  const off = button("off", t("button.hide"), svg([path("M6 6l12 12M18 6 6 18")]));
  does(main, () => shown !== undefined && ask({ is: "press", said: shown }));
  does(more, () => ask({ is: "hang", what: "menu" }));
  does(off, () => ask({ is: "hang", what: "hide" }));
  pill.replaceChildren(main, more, off);
  pill.classList.toggle("small", now.small === true);
  pill.hidden = false;
  if (focused) pill.querySelector<HTMLElement>(`.${focused}`)?.focus();
  ask({ is: "drawn" });
};

const key = location.hash.slice(1);
// The key is for this frame alone, and only once.
history.replaceState(null, "", location.pathname);
const words = loadWords();
const ask = openLine("frame", key, (all) => {
  now = all;
  void words.then(() => {
    if ((now.again ?? 0) > again) {
      again = now.again ?? 0;
      return oncemore();
    }
    draw();
  });
});
counts = watchPress(pill);
pill.addEventListener("pointerenter", () => ask({ is: "over", over: true }));
pill.addEventListener("pointerleave", () => ask({ is: "over", over: false }));
