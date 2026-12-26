// The mascot drawn from parts: his body, feet and mittens, and what stands
// beside him in a wait.  His face is in face.tsx, his open hand in hand.tsx.
// Figure.tsx puts them together standing, and WaitPicture.tsx in the moods of
// a wait, each part that moves on its own.
//
// He is 360 x 404 of the drawing's own pixels.  His outline, bevel, shine and
// colours are measured from the brand's picture of him, so a change here is
// checked beside the pictures (mascot.tsx), which it must look drawn with.
// The mittens sit on the body, with no forearm.
import type { ReactNode } from "react";

/** How tall he is, in the drawing's pixels. */
export const TALL = 404;
/** What motion turns or grows around: the floor between his feet, and the middle of the sign's box. */
export const places = { feet: [181, 400], tick: [417, 236] } as const;

/** Names an id of this drawing's own, so two on one page don't share gradients. */
export type Ids = (name: string) => string;

const BODY =
  "M158 1H203C228 1 241 13 245.5 34L263.5 119C268 140 277 152.600 297 153C307 153 314 151 325 151.600C346 153 360 168 360 189C360 207 350 221 337 237C322 257 297 290 281 317C263 352 226 371 181 371C136 371 99 352 81 317C65 290 40 257 25 237C11 221 1 207 1 189C1 168 15 153 36 151.600C47 151 56 153 66 153C85 152.600 93 140 97.500 119L115.500 34C120 13 132 1 158 1Z";
/** The lit front of the body, inside its darker left and lower bevel. */
const FRONT =
  "M168 5H205C231 4 243 14 248 34L266 119C270 138 279 151 298 151C340 146 357 166 356 187C354 203 338 220 325 234L287 277C262 310 244 352 181 353C122 352 100 312 78 280L42 233C27 215 15 204 14 188C13 170 22 157 40 153C52 152 62 156 76 154C100 150 109 138 113 119L132 36C137 14 146 5 168 5Z";
/** The line of shine from the top, down the right side and over the arm. */
const RIM =
  "M171 13H205C225 13 234.500 21 238.500 40L254.500 116C260 143 272 161.500 299 163C311 163 317 160.500 326 161.500C341 163 349.500 174 349 188";
const FOOT =
  "M-79 330C-80 345 -83 354 -86 370C-88 381 -87 392 -82 398C-79 402 -75 403 -69 403H-32C-23 403 -18 398 -16 389C-15 380 -13 374 -11 367L-18 330Z";
const MITTEN =
  "M-14 -19C-10 -32 4 -43 19 -42C36 -41 45 -27 44 -10C42 14 16 36 -9 36C-28 36 -43 18 -43 0C-43 -14 -37 -23 -27 -24C-21 -25 -16 -23 -14 -19Z";
const HUG =
  "M100 268C74 268 55 287 55 311C55 333 71 348 91 348C108 348 120 336 120 321C120 306 109 296 95 296C90 296 84 297 79 301C81 290 90 281 104 279Z";
const PILLOW =
  "M70 262C66 252 74 244 85 248C96 251 106 249 120 246C158 238 204 238 242 246C256 249 266 251 277 248C288 244 296 252 292 262C288 272 290 280 292 290C295 303 295 315 292 328C290 338 288 346 292 356C296 366 288 374 277 370C266 367 256 369 242 372C204 380 158 380 120 372C106 369 96 367 85 370C74 374 66 366 70 356C74 346 72 338 70 328C67 315 67 303 70 290C72 280 74 272 70 262Z";
export const INK = "#05060c";

/** A paint, blur or clip of `Defs`. */
export const url = (id: Ids, name: string) => `url(#${id(name)})`;
const mirrored = "translate(362 0) scale(-1 1)";

/** A gradient's stops: colour, where, and how solid. */
type Stop = readonly [color: string, at: number, opacity?: number];
const stops = (of: ReadonlyArray<Stop>) =>
  of.map(([color, at, opacity]) => (
    <stop
      key={at}
      offset={at}
      stopColor={color}
      {...(opacity === undefined ? {} : { stopOpacity: opacity })}
    />
  ));

/** A gradient along a line in the drawing's own pixels. */
const along = (
  id: string,
  [x1, y1, x2, y2]: readonly [number, number, number, number],
  of: ReadonlyArray<Stop>,
) => (
  <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
    {stops(of)}
  </linearGradient>
);

/** A glow within the shape it fills. */
const glow = (id: string, cx: number, cy: number, r: number, of: ReadonlyArray<Stop>) => (
  <radialGradient id={id} cx={cx} cy={cy} r={r}>
    {stops(of)}
  </radialGradient>
);

// How soft each blur is.  Each covers the whole drawing: a region sized to a
// thin stroke cuts its glow square, which WebKit shows.
const blurs = { line: 0.7, soft: 2, bevel: 4.8, belly: 7 } as const;
type Blur = keyof typeof blurs;

/** The gradients, blurs and clips the parts below use, once per picture. */
export const Defs = ({ id }: { id: Ids }) => (
  <defs>
    {along(
      id("side"),
      [0, 20, 0, 371],
      [
        ["#0a63e8", 0],
        ["#055ae0", 0.35],
        ["#004cc6", 0.6],
        ["#0349b8", 1],
      ],
    )}
    {along(
      id("front"),
      [118, 352, 228, 8],
      [
        ["#0072ee", 0],
        ["#007ffa", 0.14],
        ["#0090fd", 0.34],
        ["#12a0fd", 0.55],
        ["#29b0fc", 0.78],
        ["#46c0fd", 1],
      ],
    )}
    {along(
      id("right"),
      [150, 0, 352, 202],
      [
        ["#22c4f9", 0, 0],
        ["#22c8fb", 0.14],
        ["#20c4f8", 0.3],
        ["#10b4fd", 0.5],
        ["#1ebcff", 0.78],
        ["#1fbcff", 0.9],
        ["#1c9dff", 1, 0],
      ],
    )}
    {along(
      id("rim"),
      [165, 0, 352, 196],
      [
        ["#8fe6ff", 0, 0],
        ["#c9f8ff", 0.16],
        ["#e2ffff", 0.3],
        ["#7fe0ff", 0.5],
        ["#9ceaff", 0.74],
        ["#83dcff", 0.9],
        ["#5fcdff", 1, 0],
      ],
    )}
    {along(
      id("arm"),
      [70, 346, 110, 280],
      [
        ["#0259d6", 0],
        ["#0480f6", 0.5],
        ["#1b9efe", 1],
      ],
    )}
    {along(
      id("pillow"),
      [120, 350, 230, 250],
      [
        ["#b9c4ec", 0],
        ["#dfe5fb", 0.45],
        ["#fbfcff", 1],
      ],
    )}
    {along(
      id("wood"),
      [400, 400, 560, 0],
      [
        ["#e8791c", 0],
        ["#f8983a", 0.5],
        ["#ffb65c", 1],
      ],
    )}
    {along(
      id("panel"),
      [410, 380, 550, 260],
      [
        ["#ef8a2c", 0],
        ["#e27a1f", 1],
      ],
    )}
    {along(
      id("frame"),
      [380, 0, 600, 0],
      [
        ["#8b3d10", 0],
        ["#b35a1c", 1],
      ],
    )}
    {along(
      id("plaque"),
      [430, 190, 520, 70],
      [
        ["#e6e4ea", 0],
        ["#fbf8f6", 0.5],
        ["#ffffff", 1],
      ],
    )}
    {along(
      id("sign"),
      [380, 320, 520, 150],
      [
        ["#e6e4ea", 0],
        ["#fbf8f6", 0.5],
        ["#ffffff", 1],
      ],
    )}
    {along(
      id("tick"),
      [400, 252, 420, 222],
      [
        ["#12994f", 0],
        ["#2fd07a", 1],
      ],
    )}
    {along(
      id("robot"),
      [-38, 28, 8, -44],
      [
        ["#8b98ad", 0],
        ["#c3ccda", 1],
      ],
    )}
    {along(
      id("tongue"),
      [0, 224, 0, 240],
      [
        ["#ff2e2c", 0],
        ["#f4544c", 1],
      ],
    )}
    {along(
      id("pupil"),
      [0, -24, 0, 24],
      [
        ["#241a3c", 0.6, 0],
        ["#2a1d44", 0.88],
      ],
    )}
    {glow(id("mitten"), 0.66, 0.22, 0.88, [
      ["#27a8ff", 0],
      ["#0d92fe", 0.34],
      ["#0276f0", 0.68],
      ["#0252cc", 1],
    ])}
    {glow(id("foot"), 0.5, 0.74, 0.62, [
      ["#3ba4ff", 0],
      ["#1f8cf8", 0.14],
      ["#0a6fe6", 0.36],
      ["#0356cb", 0.68],
      ["#023fa8", 1],
    ])}
    {glow(id("cheek"), 0.5, 0.35, 0.7, [
      ["#ff93c2", 0],
      ["#f77fb4", 1],
    ])}
    {glow(id("knob"), 0.62, 0.3, 0.8, [
      ["#fff6cf", 0],
      ["#ffd04d", 0.45],
      ["#d48f10", 1],
    ])}
    {Object.entries(blurs).map(([name, by]) => (
      <filter
        key={name}
        id={id(name)}
        filterUnits="userSpaceOnUse"
        x={-80}
        y={-80}
        width={800}
        height={600}
      >
        <feGaussianBlur stdDeviation={by} />
      </filter>
    ))}
    <clipPath id={id("inBody")}>
      <path d={BODY} />
    </clipPath>
    <clipPath id={id("inMitten")}>
      <path d={MITTEN} />
    </clipPath>
    <clipPath id={id("inPillow")}>
      <path d={PILLOW} />
    </clipPath>
    <clipPath id={id("inFeet")}>
      <path d={FOOT} transform="translate(181 0)" />
      <path d={FOOT} transform="translate(181 0) scale(-1 1)" />
    </clipPath>
  </defs>
);

/** A line with round ends, blurred when told how. */
export const Line = ({
  d,
  color,
  width,
  id,
  blur,
  opacity,
}: {
  d: string;
  color: string;
  width: number;
  id?: Ids;
  blur?: Blur;
  opacity?: number;
}) => (
  <path
    d={d}
    fill="none"
    stroke={color}
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    opacity={opacity}
    filter={id && blur ? url(id, blur) : undefined}
  />
);

export const Feet = ({ id }: { id: Ids }) => (
  <>
    {[1, -1].map((side) => (
      <g key={side} transform={`translate(181 0) scale(${side} 1)`}>
        <path d={FOOT} fill={url(id, "foot")} />
        <Line
          d="M-81 394C-79 401 -75 402 -68 402H-34C-26 402 -22 399 -20 392"
          color="#022f8c"
          width={3.4}
          id={id}
          blur="line"
          opacity={0.7}
        />
      </g>
    ))}
    <g clipPath={url(id, "inFeet")}>
      <path
        d="M92 352C110 374 145 379 181 379C217 379 252 374 270 352L262 336H100Z"
        fill="#012f94"
        opacity={0.62}
        filter={url(id, "soft")}
      />
    </g>
  </>
);

/** Turned, he shows more of his dark left side, as the slab he is cut from would. */
export const Body = ({ id, turned = false }: { id: Ids; turned?: boolean }) => (
  <g transform={turned ? "translate(181 0) scale(.975 1) translate(-181 0)" : undefined}>
    <path d={BODY} fill={url(id, "side")} />
    <g clipPath={url(id, "inBody")}>
      <g transform={turned ? "translate(9 0)" : undefined}>
        <path d={FRONT} fill={url(id, "front")} filter={url(id, "bevel")} />
        <Line d="M41 160C52 158 62 166 80 162" color="#7fd6ff" width={3.6} id={id} blur="soft" />
      </g>
      <g transform={turned ? "translate(3.5 0)" : undefined}>
        <Line
          d="M150 5H205C234 5 243 16 247 36L264 118C269 141 280 156 299 157C311 157 317 154.500 326 155.500C346 157 356 172 356 192"
          color={url(id, "right")}
          width={15}
          id={id}
          blur="line"
        />
        <Line d={RIM} color="#3cc4ff" width={9} id={id} blur="soft" opacity={0.55} />
        <Line d={RIM} color={url(id, "rim")} width={4} opacity={0.92} />
      </g>
      <path
        d="M84 318C104 352 140 366 181 366C222 366 258 352 278 318L262 372H100Z"
        fill="#0240ae"
        filter={url(id, "belly")}
        opacity={0.85}
      />
    </g>
  </g>
);

/** A mitten, `at` its place on the body, with its shadow kept on the body. */
export const Mitten = ({
  id,
  at: [x, y],
  turn = 0,
  flip = false,
}: {
  id: Ids;
  at: readonly [number, number];
  turn?: number;
  flip?: boolean;
}) => {
  const side = `rotate(${turn}) scale(${flip ? -1 : 1} 1)`;
  return (
    <>
      <g clipPath={url(id, "inBody")}>
        <path
          d={MITTEN}
          transform={`translate(${x + 1} ${y + 4}) ${side} scale(1.05)`}
          fill="#0139a0"
          opacity={0.7}
          filter={url(id, "soft")}
        />
      </g>
      <g transform={`translate(${x} ${y}) ${side}`}>
        <path d={MITTEN} fill={url(id, "mitten")} />
        <g clipPath={url(id, "inMitten")}>
          <Line d={MITTEN} color="#0247bd" width={7} id={id} blur="soft" opacity={0.75} />
          <Line
            d="M-17 -24C-13 -13 -11 -9 -6 -5"
            color="#0247b8"
            width={5}
            id={id}
            blur="line"
            opacity={0.75}
          />
          <Line
            d="M-30 -18C-26 -20 -23 -19 -21 -16"
            color="#3fb4ff"
            width={4}
            id={id}
            blur="soft"
            opacity={0.9}
          />
          <ellipse
            cx={20}
            cy={-24}
            rx={15}
            ry={10}
            fill="#4cbcff"
            filter={url(id, "bevel")}
            opacity={0.75}
          />
        </g>
        <Line
          d="M23 -33q8 2 10.500 9"
          color="#9fe3ff"
          width={5}
          id={id}
          blur="line"
          opacity={0.85}
        />
        <Line d="M25 -32.500q5 1.500 7 5" color="#eafcff" width={2.6} id={id} blur="line" />
        <Line
          d="M36.500 -18q1.500 3.500 1 6.500"
          color="#a9e6ff"
          width={3}
          id={id}
          blur="line"
          opacity={0.8}
        />
      </g>
    </>
  );
};

/** The pillow with both arms around it, as the pose with the heart holds that. */
export const HuggedPillow = ({ id }: { id: Ids }) => (
  <>
    <g clipPath={url(id, "inBody")}>
      <path
        d={PILLOW}
        transform="translate(0 6)"
        fill="#01359a"
        opacity={0.6}
        filter={url(id, "bevel")}
      />
    </g>
    <path d={PILLOW} fill={url(id, "pillow")} />
    <g clipPath={url(id, "inPillow")}>
      <Line
        d="M66 246C78 290 62 330 64 372C90 366 110 378 181 384C250 380 280 366 302 372"
        color="#7f8fd0"
        width={17}
        id={id}
        blur="bevel"
        opacity={0.8}
      />
      <Line
        d="M122 257C160 250 206 250 240 257C258 261 270 262 277 262C279 270 277 280 280 292"
        color="#fff"
        width={4.5}
        id={id}
        blur="line"
      />
      <Line
        d="M84 260q12 5 18 14M278 262q-10 4 -15 12M84 358q12 -5 18 -14M278 358q-12 -5 -18 -14"
        color="#9aa8de"
        width={3.4}
        id={id}
        blur="line"
      />
    </g>
    {["", mirrored].map((side) => (
      <g key={side} transform={side || undefined}>
        <path
          d={HUG}
          transform="translate(2 3)"
          fill="#013a9e"
          opacity={0.45}
          filter={url(id, "soft")}
        />
        <path
          d="M100 268C74 268 55 287 55 311C55 333 71 348 91 348L108 312C112 298 112 282 104 269Z"
          fill="#0350c4"
        />
        <path d={HUG} fill={url(id, "arm")} />
        <ellipse
          cx={99}
          cy={310}
          rx={13}
          ry={8}
          fill="#4cbcff"
          opacity={0.8}
          filter={url(id, "bevel")}
        />
        <Line d="M101 302.500q7 1.500 9 8" color="#e2faff" width={3} id={id} blur="line" />
      </g>
    ))}
  </>
);

/** One z of a snore, the `n`th of three, each larger and higher. */
export const Snore = ({ n }: { n: 0 | 1 | 2 }) => {
  const [x, y, size, width] = (
    [
      [292, 104, 22, 8],
      [330, 50, 30, 10],
      [374, -18, 38, 12],
    ] as const
  )[n];
  const d = `M${x} ${y}h${size}l${-size} ${size}h${size}`;
  return (
    <>
      <Line d={d} color="#0b5fdc" width={width + 5} />
      <Line d={d} color="#7fd0ff" width={width} />
    </>
  );
};

/** Marks where the mitten hits the door. */
export const Knock = () => {
  const d = "M398 212l13 -22M371 199l-2 -26";
  return (
    <>
      <Line d={d} color="#fff" width={17} />
      <Line d={d} color="#1a96ff" width={10} />
    </>
  );
};

/** A closed door, with `children`, 82 by 82 around 0 0, on its plaque. */
export const Door = ({ id, children }: { id: Ids; children: ReactNode }) => (
  <>
    <rect x={374} y={-6} width={224} height={410} rx={44} fill={url(id, "frame")} />
    <Line
      d="M420 1H556C580 1 591 14 591 38V200"
      color="#e79a54"
      width={3.6}
      id={id}
      blur="line"
      opacity={0.9}
    />
    <rect x={390} y={11} width={192} height={393} rx={32} fill="#5f2505" />
    <rect x={393} y={14} width={186} height={390} rx={30} fill="#c95c0b" />
    <rect
      x={406}
      y={18}
      width={172}
      height={374}
      rx={26}
      fill={url(id, "wood")}
      filter={url(id, "bevel")}
    />
    <Line
      d="M424 26H544C561 26 568 34 568 52V170"
      color="#fff0cf"
      width={3.6}
      id={id}
      blur="line"
    />
    <rect x={420} y={246} width={132} height={126} rx={18} fill="#b9560e" />
    <rect
      x={424}
      y={251}
      width={128}
      height={121}
      rx={16}
      fill={url(id, "panel")}
      filter={url(id, "line")}
    />
    <Line
      d="M438 371H536C546 371 551 366 551 356V275"
      color="#ffcf8d"
      width={3}
      id={id}
      blur="line"
      opacity={0.8}
    />
    <circle cx={486} cy={131} r={64} fill="#a94a0a" opacity={0.6} filter={url(id, "soft")} />
    <circle cx={486} cy={128} r={62} fill={url(id, "plaque")} />
    <Line d="M500 73A57 57 0 0 1 541 114" color="#fff" width={4} />
    <g transform="translate(486 128)">{children}</g>
    <ellipse
      cx={553}
      cy={222}
      rx={14}
      ry={13}
      fill="#8a3a08"
      opacity={0.7}
      filter={url(id, "soft")}
    />
    <circle cx={553} cy={217} r={13} fill={url(id, "knob")} />
  </>
);

/** The sign of a bot check: an empty box beside a crossed-out robot, with no words. */
export const BotSign = ({ id }: { id: Ids }) => (
  <>
    <rect x={355} y={148} width={253} height={177} rx={42} fill="#929db8" />
    <rect
      x={361}
      y={152}
      width={245}
      height={165}
      rx={38}
      fill={url(id, "sign")}
      filter={url(id, "line")}
    />
    <Line d="M396 163H566C585 163 595 173 595 192V236" color="#fff" width={5} />
    <rect x={454} y={322} width={54} height={82} rx={10} fill="#7f8aa6" />
    <rect x={462} y={322} width={38} height={82} rx={8} fill="#a5afc6" />
    <rect x={380} y={199} width={74} height={74} rx={19} fill="#7b88a8" />
    <rect x={386} y={205} width={62} height={62} rx={14} fill="#fff" />
    <g transform="translate(520 246)">
      <Line d="M0 -44v-16" color="#8794a8" width={7} />
      <circle cy={-64} r={7} fill="#ff6a5e" />
      <rect x={-46} y={-6} width={92} height={24} rx={12} fill="#7c899e" />
      <rect x={-38} y={-44} width={76} height={72} rx={20} fill={url(id, "robot")} />
      <Line d="M-14 -36H20q10 0 10 10v10" color="#fff" width={3} opacity={0.9} />
      <rect x={-27} y={-20} width={54} height={25} rx={12} fill="#1a2436" />
      <circle cx={-12} cy={-8} r={5.5} fill="#62e6ff" />
      <circle cx={12} cy={-8} r={5.5} fill="#62e6ff" />
      <Line d="M-13 16h26" color="#5e6b80" width={4} />
      <Line d="M-44 36L44 -52" color="#fff" width={17} />
      <Line d="M-44 36L44 -52" color="#ff2d3f" width={10} />
    </g>
  </>
);

export const Tick = ({ id }: { id: Ids }) => (
  <Line d="M400 238l13 14l24 -30" color={url(id, "tick")} width={13} />
);
