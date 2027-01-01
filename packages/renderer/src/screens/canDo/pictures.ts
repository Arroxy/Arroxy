// The pictures of the loops' videos: small landscapes, a sky in three colours,
// a sun and two dark hills, drawn here so no picture file ships for them.  First
// start's demonstration takes `bunny`, for the film its link leads to.
const skies = {
  kite: ["#0f2027", "#2c5364", "#7ad7f0"],
  bread: ["#3a1c71", "#d76d77", "#ffaf7b"],
  harbour: ["#134e5e", "#71b280", "#f5f7a8"],
  train: ["#1a1a40", "#7a0bc0", "#fa58b6"],
  bunny: ["#4aa3df", "#a8dcf0", "#fdf3c0"],
  lesson1: ["#3b2a1a", "#8a5a2b", "#f0c27b"],
  lesson2: ["#14323d", "#2f7f86", "#bfe8d4"],
  lesson3: ["#3a1230", "#a33a5e", "#ffc0a0"],
} as const;
export type Art = keyof typeof skies;

// A big grey rabbit on its hill, for a film about one: its ears, head, face and body.
const BUNNY =
  '<g transform="translate(150 60)"><g fill="#b9b3b0"><ellipse cx="42" cy="28" rx="13" ry="42" transform="rotate(-10 42 28)"/><ellipse cx="80" cy="28" rx="13" ry="42" transform="rotate(10 80 28)"/><ellipse cx="61" cy="172" rx="64" ry="66"/><circle cx="61" cy="88" r="42"/></g><g fill="#f0c4c0"><ellipse cx="42" cy="30" rx="6" ry="30" transform="rotate(-10 42 30)"/><ellipse cx="80" cy="30" rx="6" ry="30" transform="rotate(10 80 30)"/></g><g fill="#f4f1ee"><ellipse cx="61" cy="180" rx="38" ry="46"/><ellipse cx="61" cy="103" rx="24" ry="17"/></g><g fill="#2b2523"><circle cx="46" cy="80" r="5"/><circle cx="76" cy="80" r="5"/><ellipse cx="61" cy="95" rx="7" ry="5"/></g></g>';

// A guitar, lying a little aslant, for the lessons of a course.
const GUITAR =
  '<g transform="rotate(-24 240 135)"><rect x="232" y="127" width="190" height="16" fill="#2b1c12"/><rect x="416" y="120" width="34" height="30" rx="5" fill="#2b1c12"/><circle cx="205" cy="135" r="46" fill="#c9843c"/><circle cx="135" cy="135" r="62" fill="#c9843c"/><circle cx="196" cy="135" r="19" fill="#2b1c12"/><rect x="92" y="117" width="11" height="36" rx="3" fill="#2b1c12"/><path d="M100 130h340M100 135h340M100 140h340" stroke="#f4e6cf" stroke-width="1.5"/></g>';

const drawn = (art: Art) => {
  const [from, mid, to] = skies[art];
  const at = Object.keys(skies).indexOf(art);
  const y = 150 + at * 17;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 270"><linearGradient id="s" x2="1" y2="1"><stop stop-color="${from}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${to}"/></linearGradient><path fill="url(#s)" d="M0 0h480v270H0z"/><circle cx="${290 + at * 35}" cy="78" r="30" fill="${to}" opacity=".7"/><path opacity=".28" d="M0 ${y + 40}q120-40 240-10t240-20v300H0z"/><path opacity=".32" d="M0 ${y + 70}q150-35 290-8t190-7v300H0z"/>${art === "bunny" ? BUNNY : art.startsWith("lesson") ? GUITAR : ""}</svg>`,
  )}`;
};
/** The picture of the loops' video `art`, as an address. */
export const pictureOf = (art: string): string | undefined =>
  art in skies ? drawn(art as Art) : undefined;
