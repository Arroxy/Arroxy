// What `float.test.ts` puts into a page: the button as the page's script wires
// it, with empty frames for its pages, and what it told the background.

import type { Thing } from "../src/kinds.ts";
import { makeFloat } from "../src/page/float.ts";
import { makeLayer } from "../src/page/layer.ts";
import { makeLinks } from "../src/page/links.ts";
import { site } from "../src/site.ts";

const links = makeLinks(document, site);
/** Every button there was, by its number, with the link it is for. */
const made = new Map<number, string>();
const gone = new Set<number>();
const float = makeFloat({
  layer: makeLayer(document),
  standing: links.standing,
  thing: (p) => links.thingOf(p),
  leads: links.leads,
  meet: links.meet,
  stand: (at: number, thing: Thing | undefined) => {
    made.set(at, thing?.link ?? "none");
    // Its page says so once it has drawn itself, and as the pointer comes on it or leaves it.
    setTimeout(() => {
      float.drawn(at);
      const frame = float.of(at)?.frame;
      frame?.addEventListener("mouseenter", () => float.over(at, true));
      frame?.addEventListener("mouseleave", () => float.over(at, false));
    }, 20);
    return Promise.resolve("about:blank");
  },
  pointed: () => {},
  gone: (at) => gone.add(at),
  moved: () => {},
});
float.may({ on: true, show: "point" });
// As the page's script looks at it: each second, and soon after a video came.
setInterval(float.beat, 1000);
new MutationObserver(() => setTimeout(float.beat, 50)).observe(document.body, {
  subtree: true,
  childList: true,
});
float.beat();

/** The buttons that show now, as `number link`. */
const ask = (): ReadonlyArray<string> =>
  [...made]
    .filter(([at]) => !gone.has(at) && float.of(at)?.frame.style.visibility === "visible")
    .map(([at, link]) => `${at} ${link}`);
/** Whether a press on each of them would count, as the page sees it. */
const counts = (): ReadonlyArray<boolean> =>
  [...made.keys()].filter((at) => !gone.has(at)).map(float.still);
const asks = Object.assign(ask, { counts });
export type Ask = typeof asks;
export default asks;
