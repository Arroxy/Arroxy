// The mascot's face: his eyes, cheeks and mouths, and how all of them turn to
// what stands beside him.  Where he looks is decided here alone.
//
// Judge a change to it at the size the app shows him, his whole figure in
// view: eyes that look right close up have read as crossed there.
import type { ReactNode } from "react";
import { type Ids, INK, Line, url } from "./drawing";

/** The middles of each pair, on a face that looks at the user. */
const EYES = { x: [132, 235], y: 182 } as const;
/** An eye's white. */
const WHITE = { rx: 26.8, ry: 28.8 } as const;
const PUPILS = { x: [137.7, 229.5], y: 183.7 } as const;
const CHEEKS = { x: [105.7, 261], y: 215 } as const;
/** Where a pupil goes in its white, from the white's middle, its size there, and where its shine sits. */
type Aside = {
  readonly across: number;
  readonly down: number;
  readonly size: number;
  readonly shine: number;
};
/**
 * Where both pupils go as he looks at what is beside him: the mark on the
 * door, above his eyes, or the box, below them.  The same in both eyes, so
 * each points at it with the other covered: a pupil left near the middle
 * looks at the user, however far the face has turned.
 *
 * At the door they are smaller, inside their whites' edge, which suits his
 * worry.  At the box they keep their size and go under the edge, which cuts
 * them, so their shine moves inward to stay whole.
 */
const ASIDE = {
  mark: { across: 9.6, down: -3, size: 0.8, shine: 8 },
  box: { across: 14.5, down: 3.5, size: 1, shine: -3 },
} as const satisfies Record<string, Aside>;
/** How narrow the far eye gets: narrower, as the ball has it, it doesn't show where it looks. */
const FAR = 0.92;

/** How a part of the face goes as he turns, in the drawing's pixels, around its own middle. */
export type Turn = {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly at: readonly [x: number, y: number];
};

const MIDDLE = 181;
const YAW = (17 * Math.PI) / 180;
/**
 * The turn of a part at `x`, `y`: his face sits on a ball, so each part goes
 * by its own depth, `radius`, the far eye narrows and the near one widens.
 * Parts slid all alike looked like a mask, and pupils moved in a face that
 * hadn't turned looked like eyes that disagree.
 */
const onBall = (x: number, y: number, radius: number, dy: number, narrowest = 0): Turn => {
  const from = Math.asin((x - MIDDLE) / radius);
  const to = from + YAW;
  const sx = Math.max(narrowest, Math.cos(to) / Math.cos(from));
  return { dx: MIDDLE + radius * Math.sin(to) - x, dy, sx, sy: 1 + (sx - 1) * 0.3, at: [x, y] };
};

/** How his face goes as he turns to the door's `mark` or the `box`. */
export const turnsTo = (what: keyof typeof ASIDE) => {
  const dy = what === "mark" ? -5 : 5;
  const [left, right] = EYES.x;
  return {
    /** For each white, and the pupil in it. */
    eyes: [onBall(left, EYES.y, 125, dy), onBall(right, EYES.y, 125, dy, FAR)] as const,
    aside: ASIDE[what],
    // The near cheek would widen past a cheek's shape.
    cheeks: [
      { ...onBall(CHEEKS.x[0], CHEEKS.y, 132, dy), sx: 1.06 },
      onBall(CHEEKS.x[1], CHEEKS.y, 132, dy),
    ] as const,
    mouth: onBall(184, 222, 138, dy),
  };
};

/** Which of a pair: 0 the one on the picture's left, 1 the other. */
type Side = { id: Ids; side: 0 | 1 };

export const Cheek = ({ id, side }: Side) => (
  <ellipse cx={CHEEKS.x[side]} cy={CHEEKS.y} rx={12.3} ry={9.4} fill={url(id, "cheek")} />
);

export const White = ({ id, side }: Side) => {
  const x = EYES.x[side];
  return (
    <>
      <ellipse
        cx={x}
        cy={EYES.y - 1}
        rx={27.6}
        ry={29.4}
        fill="#0b57d6"
        opacity={0.75}
        filter={url(id, "line")}
      />
      <ellipse cx={x} cy={EYES.y} {...WHITE} fill="#fdfdff" />
    </>
  );
};

/**
 * At rest where the other poses have it: inward, touching its white's inner
 * edge.  `aside`: where he looks at a thing beside him, within its white.
 */
export const Pupil = ({ id, side, aside }: Side & { aside?: Aside | undefined }) => {
  const pupil = (
    <>
      <ellipse rx={20.8} ry={24} fill="#020204" />
      <ellipse rx={20} ry={23} fill={url(id, "pupil")} />
      <ellipse cy={-3.7} rx={11.5} ry={16.5} fill="#020204" filter={url(id, "line")} />
      <circle cx={aside?.shine ?? 8} cy={-12.2} r={7.4} fill="#fff" />
    </>
  );
  if (!aside) return <g transform={`translate(${PUPILS.x[side]} ${PUPILS.y})`}>{pupil}</g>;
  const white = `white${side}`;
  const { across, down, size } = aside;
  return (
    <>
      <clipPath id={id(white)}>
        <ellipse cx={EYES.x[side]} cy={EYES.y} {...WHITE} />
      </clipPath>
      <g clipPath={url(id, white)}>
        <g transform={`translate(${EYES.x[side] + across} ${EYES.y + down}) scale(${size})`}>
          {pupil}
        </g>
      </g>
    </>
  );
};

export const Lid = ({ side }: { side: 0 | 1 }) => (
  <Line
    d={side === 0 ? "M108 192C116 174 142 174 152 192" : "M213 192C222 174 248 174 257 192"}
    color={INK}
    width={6.4}
  />
);

export const AsleepEyes = () => (
  <>
    <Line d="M106 181C113 200 143 202 153 184" color={INK} width={6} />
    <Line d="M104.500 192.500C107 196.500 110.500 199.500 114.500 201" color={INK} width={4.2} />
    <Line d="M213 184C223 202 253 200 260 181" color={INK} width={6} />
    <Line d="M261.500 192.500C259 196.500 255.500 199.500 251.500 201" color={INK} width={4.2} />
  </>
);

const smile = (id: Ids) => (
  <>
    <path
      d="M156 214C156 207 161 205.500 166.500 206.500C173 208.500 177 212 184 212C191 212 195 208.500 201.500 206.500C207 205.500 212 207 212 214C212 229 201 240 184 240C167 240 156 229 156 214Z"
      fill={INK}
      stroke="#37b0f8"
      strokeWidth={0.8}
    />
    <path
      d="M164.500 232.500C169 226.500 176 224 184 224C192 224 199 226.500 203.500 232.500C198.500 237 192 239.400 184 239.400C176 239.400 169.500 237 164.500 232.500Z"
      fill={url(id, "tongue")}
    />
    <Line d="M190 232q4 1 6 -1.500" color="#ff9c92" width={2.2} opacity={0.9} />
  </>
);

const mouths = {
  smile,
  /** His widest smile, for good news. */
  grin: (id: Ids) => (
    <g transform="translate(184 210) scale(1.32 1.5) translate(-184 -207)">{smile(id)}</g>
  ),
  worried: () => <Line d="M170 224C175 216 193 216 198 224" color={INK} width={6} />,
  oh: (id: Ids) => (
    <>
      <path
        d="M171 218C171 210 177 207 184 207C191 207 197 210 197 218C197 230 191 236 184 236C177 236 171 230 171 218Z"
        fill={INK}
      />
      <path
        d="M174.500 229C178 224.500 190 224.500 193.500 229C191 233.500 188 235.400 184 235.400C180 235.400 177 233.500 174.500 229Z"
        fill={url(id, "tongue")}
      />
    </>
  ),
  breath: () => (
    <>
      <ellipse cx={184} cy={222} rx={9} ry={8.5} fill={INK} />
      <path
        d="M177.500 226Q184 220 190.500 226Q188 230.300 184 230.300Q180 230.300 177.500 226Z"
        fill="#f4443e"
      />
    </>
  ),
} satisfies Record<string, (id: Ids) => ReactNode>;

export const Mouth = ({ id, as }: { id: Ids; as: keyof typeof mouths }) => <>{mouths[as](id)}</>;
