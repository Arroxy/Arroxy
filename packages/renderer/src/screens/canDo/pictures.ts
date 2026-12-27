// The pictures of the loops' videos: small landscapes, a sky in three colours,
// a sun and two dark hills, drawn here so no picture file ships for them.
const skies = {
  kite: ["#0f2027", "#2c5364", "#7ad7f0"],
  bread: ["#3a1c71", "#d76d77", "#ffaf7b"],
  harbour: ["#134e5e", "#71b280", "#f5f7a8"],
  train: ["#1a1a40", "#7a0bc0", "#fa58b6"],
} as const;
export type Art = keyof typeof skies;

const drawn = (art: Art) => {
  const [from, mid, to] = skies[art];
  const at = Object.keys(skies).indexOf(art);
  const y = 150 + at * 17;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 270"><linearGradient id="s" x2="1" y2="1"><stop stop-color="${from}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${to}"/></linearGradient><path fill="url(#s)" d="M0 0h480v270H0z"/><circle cx="${290 + at * 35}" cy="78" r="30" fill="${to}" opacity=".7"/><path opacity=".28" d="M0 ${y + 40}q120-40 240-10t240-20v300H0z"/><path opacity=".32" d="M0 ${y + 70}q150-35 290-8t190-7v300H0z"/></svg>`,
  )}`;
};
/** The picture of the loops' video `art`, as an address. */
export const pictureOf = (art: string): string | undefined =>
  art in skies ? drawn(art as Art) : undefined;
