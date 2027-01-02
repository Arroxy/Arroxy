// What `own.test.ts` puts into a page: asks the page's reader for each video, and for what it offers.

import { makeLinks } from "../src/page/links.ts";
import { boxOf, holds, makeDeep } from "../src/page/tree.ts";
import { site } from "../src/site.ts";

const links = makeLinks(document, site);

/** The link of each of these videos by both ways to ask for it; `stays`: they aren't brought into view. */
const ask = (ids: ReadonlyArray<string>, stays: boolean) => {
  // As the page's script does over and over; with no videos asked for, nothing else.
  links.standing();
  return Object.fromEntries(
    ids.map((id) => {
      const el = makeDeep(document).all<HTMLVideoElement | HTMLIFrameElement>(`#${id}`)[0]!;
      if (!stays) el.scrollIntoView({ block: "center", behavior: "instant" });
      const p = links.standing().find((x) => x === el || holds(x, el));
      const r = boxOf(el);
      const click = { el, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
      const meant = links.clicked(
        el.localName === "iframe"
          ? { frame: el.src }
          : { src: (el as HTMLVideoElement).currentSrc },
        click,
      );
      return [
        id,
        {
          button: (p && links.thingOf(p)?.link) ?? "none",
          click: "thing" in meant ? meant.thing.link : "none",
        },
      ];
    }),
  );
};
/** What is offered to pick from for the video `at`, for one that is gone since, or with the toolbar's press: `rank link title` of each. */
const offers = (at: string | undefined, isGone: boolean): ReadonlyArray<string> => {
  const el = at === undefined ? undefined : document.querySelector(`#${at}`)!;
  const by = el && links.players().find((x) => x === el || holds(x, el));
  if (el && !by) throw new Error("no player there");
  return links
    .look(by, isGone ? { isUnsure: true } : {})
    .things.map((t) => `${t.rank ?? "here"} ${t.link} ${t.title}`);
};
const asks = { ask, offers };
export type Asks = typeof asks;
export default asks;
