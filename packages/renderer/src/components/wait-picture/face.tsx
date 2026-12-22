// The mascot's face: his eyes, cheeks and mouths, and how all of them turn to
// what stands beside him.  Where he looks is decided here alone.
//
// Judge a change to it at the size the app shows him, his whole figure in
// view: eyes that look right close up have read as crossed there.
import type { ReactNode } from "react";
import { type Ids, INK, Line, url } from "./drawing";

/** The middles of each pair, on a face that looks at the user. */
const EYES = { x: [132, 235], y: 182 } as const;
const PUPILS = { x: [137.7, 229.5], y: 183.7 } as const;
const CHEEKS = { x: [105.7, 261], y: 215 } as const;
/**
 * Where both pupils go in their whites as he looks at what is beside him,
 * from each white's middle, and their size there.  The same in both eyes, so
 * each points at it with the other covered: a pupil left in the middle looks
 * at the user, however far the face has turned.  They touch their whites'
 * edge and don't cross it: larger ones leave too little white to tell where
 * they look, and more `level` leaves less room to go across.
 */
const ASIDE = { across: 9.6, level: 3, size: 0.8 } as const;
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

/** What he turns to is above his eyes (`up`), as the mark on the door, or below them, as the box. */
export const turnsTo = (up: boolean) => {
  const dy = up ? -5 : 5;
  const [left, right] = EYES.x;
  const eyes = [onBall(left, EYES.y, 125, dy), onBall(right, EYES.y, 125, dy, FAR)] as const;
  const pupil = (side: 0 | 1): Turn => {
    const eye = eyes[side];
    const x = PUPILS.x[side];
    return {
      dx: EYES.x[side] + eye.dx + eye.sx * ASIDE.across - x,
      dy: EYES.y + eye.dy + eye.sy * (up ? -ASIDE.level : ASIDE.level) - PUPILS.y,
      sx: eye.sx * ASIDE.size,
      sy: eye.sy * ASIDE.size,
      at: [x, PUPILS.y],
    };
  };
  return {
    eyes,
    pupils: [pupil(0), pupil(1)] as const,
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
      <ellipse cx={x} cy={EYES.y} rx={26.8} ry={28.8} fill="#fdfdff" />
    </>
  );
};

/** At rest where the other poses have it: inward, touching its white's inner edge. */
export const Pupil = ({ id, side }: Side) => (
  <g transform={`translate(${PUPILS.x[side]} ${PUPILS.y})`}>
    <ellipse rx={20.8} ry={24} fill="#020204" />
    <ellipse rx={20} ry={23} fill={url(id, "pupil")} />
    <ellipse cy={-3.7} rx={11.5} ry={16.5} fill="#020204" filter={url(id, "line")} />
    <circle cx={8} cy={-12.2} r={7.4} fill="#fff" />
  </g>
);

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

const mouths = {
  smile: (id: Ids) => (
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
