// The mascot's open hand, for his greeting: a mitten with three fat fingers,
// on an arm that comes out of his lower side.
import { type Ids, Line, url } from "./drawing";

/** The hand's outline, fingers up, its wrist at 0 40 bending off into his body. */
const HAND =
  "M26 74C-10 60 -24.900 12 -31.400 1.900L-45.600 -19.900A17 17 0 0 1 -17.100 -38.400L-14.400 -34.300Q-11.200 -29.300 -11.100 -35.300L-10.900 -42.300A17.500 17.500 0 0 1 24.100 -41.700L23.700 -22.100Q23.600 -13.100 31.400 -17.600L32.200 -18.100A14 14 0 0 1 46.200 6.100L25.500 18.100C16.800 23.100 19 40 34 78Z";
/** Each fingertip's middle and size. */
const TIPS = [
  { x: -31.3, y: -29.2, r: 17 },
  { x: 6.6, y: -42, r: 17.5 },
  { x: 39.2, y: -6, r: 14 },
] as const;
const CREASES = ["M-11.200 -30.300L-12.200 -20.300", "M23.600 -14.100L16.600 -7.100"] as const;
const PLACE = "translate(79 299) rotate(-43) scale(1.17) translate(0 -42)";

/** The shine on a fingertip, along its upper right edge. */
const shine = ({ x, y, r }: (typeof TIPS)[number]) => {
  const q = r - 4.8;
  const at = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return `${x + Math.sin(a) * q} ${y - Math.cos(a) * q}`;
  };
  return `M${at(5)}A${q} ${q} 0 0 1 ${at(62)}`;
};

/** What `Hand` paints with, beside `Defs`. */
export const HandDefs = ({ id }: { id: Ids }) => (
  <defs>
    <linearGradient id={id("wrist")} gradientUnits="userSpaceOnUse" x1={0} y1={50} x2={0} y2={22}>
      <stop offset={0} stopColor="#000" />
      <stop offset={1} stopColor="#fff" />
    </linearGradient>
    <mask id={id("fades")} maskUnits="userSpaceOnUse" x={-90} y={-75} width={180} height={160}>
      <rect x={-90} y={-75} width={180} height={160} fill={url(id, "wrist")} />
    </mask>
    <clipPath id={id("inHand")}>
      <path d={HAND} />
    </clipPath>
  </defs>
);

/**
 * The hand, drawn twice for one arm: whole `behind` his body, then over it
 * with the wrist fading into his side.  The second alone would show its
 * faded wrist beside his body, the first alone would be cut by his side.
 */
export const Hand = ({ id, behind = false }: { id: Ids; behind?: boolean }) => (
  <g transform={PLACE}>
    <g mask={behind ? undefined : url(id, "fades")}>
      <path d={HAND} fill={url(id, "mitten")} />
      <g clipPath={url(id, "inHand")}>
        <Line d={HAND} color="#0247bd" width={7.5} id={id} blur="soft" opacity={0.78} />
        <ellipse
          cx={2}
          cy={-4}
          rx={21}
          ry={17}
          fill="#37b0ff"
          opacity={0.5}
          filter={url(id, "bevel")}
        />
        {TIPS.map(({ x, y, r }) => (
          <circle
            key={x}
            cx={x + 2}
            cy={y}
            r={r * 0.6}
            fill="#4cbcff"
            opacity={0.6}
            filter={url(id, "soft")}
          />
        ))}
        {CREASES.map((d) => (
          <Line key={d} d={d} color="#0247b8" width={3.4} id={id} blur="line" opacity={0.5} />
        ))}
      </g>
      {TIPS.map((tip) => (
        <Line
          key={tip.x}
          d={shine(tip)}
          color="#c4f1ff"
          width={3.4}
          id={id}
          blur="line"
          opacity={0.9}
        />
      ))}
    </g>
  </g>
);

/** The hand's shadow, for a clip that keeps it on his body. */
export const HandShadow = ({ id }: { id: Ids }) => (
  <path
    d={HAND}
    transform={`translate(2 6) ${PLACE}`}
    fill="#0139a0"
    opacity={0.55}
    filter={url(id, "soft")}
    mask={url(id, "fades")}
  />
);
