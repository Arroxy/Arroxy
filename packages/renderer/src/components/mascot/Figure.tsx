// The mascot's whole figure in the poses that are drawn, not pictures, so
// they are sharp at any size.  Each is one SVG group in the drawing's own
// pixels (drawing.tsx); mascot.tsx frames it.
import { type ReactNode, useId } from "react";
import { Body, Defs, Feet, type Ids, Mitten, url } from "./drawing";
import { Cheek, Lid, Mouth, Pupil, White } from "./face";
import { Hand, HandDefs, HandShadow } from "./hand";
import "./wave.css";

/** Each bit of confetti: its middle, turn, size, and the colours of its face and edge. */
const CONFETTI = [
  [6, 74, 50, 40, 21, "#ffb02e", "#e08a10"],
  [330, 14, -24, 40, 21, "#ffb02e", "#e08a10"],
  [388, 108, 62, 21, 17, "#f25bbd", "#cf3796"],
  [390, 298, -34, 34, 20, "#22bf7c", "#109158"],
  [-12, 322, 42, 32, 20, "#8466f0", "#5f40cf"],
  [338, 92, 38, 11, 34, "#2aa5f2", "#0f78cc"],
] as const;

const Confetti = () => (
  <>
    {CONFETTI.map(([x, y, turn, w, h, face, edge]) => (
      <g key={x} transform={`translate(${x} ${y}) rotate(${turn}) translate(${-w / 2} ${-h / 2})`}>
        <rect width={w} height={h} rx={5} fill={edge} />
        <rect width={w} height={h - 5} rx={4.5} fill={face} />
        <rect x={4} y={3} width={w - 8} height={3} rx={1.5} fill="#fff" opacity={0.5} />
      </g>
    ))}
  </>
);

const sides = [0, 1] as const;

/** Both hands on his belly. */
const Resting = ({ id }: { id: Ids }) => (
  <>
    <Mitten id={id} at={[108, 313]} turn={4} />
    <Mitten id={id} at={[252, 313]} turn={-6} flip />
  </>
);

/** What a pose adds to him: behind everything, behind his body, his mouth, and before his body. */
type Parts = {
  readonly around?: ReactNode;
  readonly behind?: ReactNode;
  readonly mouth: "smile" | "grin";
  readonly hands: ReactNode;
};
const poses = {
  choosing: (id: Ids): Parts => ({ mouth: "smile", hands: <Resting id={id} /> }),
  finished: (id: Ids): Parts => ({
    around: <Confetti />,
    mouth: "grin",
    hands: <Resting id={id} />,
  }),
  hi: (id: Ids): Parts => ({
    around: <HandDefs id={id} />,
    behind: (
      <g className="mascot-arm">
        <Hand id={id} behind />
      </g>
    ),
    mouth: "smile",
    hands: (
      <>
        <Mitten id={id} at={[246, 318]} turn={-6} flip />
        <g clipPath={url(id, "inBody")}>
          <g className="mascot-arm">
            <HandShadow id={id} />
          </g>
        </g>
        <g className="mascot-arm">
          <Hand id={id} />
        </g>
      </>
    ),
  }),
};
type Drawn = keyof typeof poses;

/** The classes are what wave.css moves. */
export function Figure({ pose }: { pose: Drawn }) {
  const own = useId();
  const id: Ids = (name) => `${own}${name}`;
  const { around, behind, mouth, hands } = poses[pose](id);
  return (
    <>
      <Defs id={id} />
      {around}
      <Feet id={id} />
      <g className="mascot-lean">
        {behind}
        <Body id={id} />
        {sides.map((n) => (
          <Cheek key={n} id={id} side={n} />
        ))}
        <g className="mascot-eyes">
          {sides.map((n) => (
            <g key={n}>
              <White id={id} side={n} />
              <Pupil id={id} side={n} />
            </g>
          ))}
        </g>
        <g className="mascot-lids">
          {sides.map((n) => (
            <Lid key={n} side={n} />
          ))}
        </g>
        <Mouth id={id} as={mouth} />
        {hands}
      </g>
    </>
  );
}
