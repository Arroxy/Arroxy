// Arroxy's mascot, the brand's character, in the pose that fits the moment:
// saying hi where nothing is happening yet, thinking while the user chooses,
// cheering when everything is done, with a heart where Arroxy asks for
// feedback or support, and in full while Arroxy starts or stops; never beside
// a failure (DESIGN.md, Components).  Always decoration beside words that say
// the same, so it has no alt text.  The moods of a download's wait for its
// site, which move, are wait-picture/.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import love from "@/assets/mascot/love.png";
import main from "@/assets/mascot/main.png";
import { useText } from "@/i18n";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useSeen } from "@/lib/seen";
import { cn } from "@/lib/utils";
import { Figure } from "./mascot/Figure";

const pictures = { love, main } as const;
/** Each frame's width, and how far in he stands, at the frame's height and scale (`FRAME`). */
const drawn = {
  choosing: { width: 104, left: 1.36 },
  finished: { width: 145, left: 21.5 },
  hi: { width: 136, left: 7.46 },
} as const;
const FRAME = { height: 127, top: 9.47, scale: 0.2798 } as const;

/** A place where he waves as he greets. */
type Place = "first start" | "downloads";

export function Mascot({
  pose,
  waves,
  className,
}: {
  pose: keyof typeof drawn | keyof typeof pictures;
  /**
   * For `hi`: he waves here the first time he is seen after Arroxy opens,
   * once, then stands still, as he does without this.
   */
  waves?: Place | undefined;
  className?: string;
}) {
  if (pose === "hi") return <Greeting key={waves} waves={waves} className={className} />;
  if (pose === "love" || pose === "main")
    return (
      <img
        src={pictures[pose]}
        alt=""
        aria-hidden
        draggable={false}
        className={cn("shrink-0 object-contain select-none", className)}
      />
    );
  return (
    <svg
      viewBox={`0 0 ${drawn[pose].width} ${FRAME.height}`}
      aria-hidden
      className={cn("shrink-0 overflow-visible select-none", className)}
    >
      <Standing pose={pose} />
    </svg>
  );
}

const Standing = ({ pose }: { pose: keyof typeof drawn }) => (
  <g transform={`translate(${drawn[pose].left} ${FRAME.top}) scale(${FRAME.scale})`}>
    <Figure pose={pose} />
  </g>
);

// Where he has waved since the window's page loaded.  Closing the window only
// hides it, so opening it again brings no second wave.
const waved = new Set<Place>();

/** Whether his wave at `place` is still to come, or on now, and what ends it. */
function useWave(place: Place | undefined, ref: RefObject<Element | null>) {
  const lessMotion = useReducedMotion();
  const seen = useSeen(ref);
  const [wave, setWave] = useState<"coming" | "on" | undefined>(
    place === undefined || waved.has(place) ? undefined : "coming",
  );
  useEffect(() => {
    if (place === undefined || wave !== "coming" || !seen) return;
    waved.add(place);
    setWave(lessMotion ? undefined : "on");
  }, [place, wave, seen, lessMotion]);
  return [lessMotion ? undefined : wave, () => setWave(undefined)] as const;
}

// Where his speech bubble starts: words are never drawn into a picture, so
// the greeting is text in the window's language, in a bubble as wide as the
// word, scaled with him.
const BUBBLE = { x: 91, y: 9, height: 28, pad: 9 };

function Greeting({
  waves,
  className,
}: {
  waves?: Place | undefined;
  className?: string | undefined;
}) {
  const x = useText();
  const word = x.t("app.hi");
  const picture = useRef<SVGSVGElement>(null);
  const [wave, ended] = useWave(waves, picture);
  const text = useRef<SVGTextElement>(null);
  const [wide, setWide] = useState<number>(BUBBLE.height);
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const measured = text.current?.getComputedTextLength();
      if (live && measured) setWide(Math.max(BUBBLE.height, measured + 2 * BUBBLE.pad));
    };
    measure();
    // Measured again once the window's fonts load, which may draw the word wider.
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [word]);
  const { x: left, y: top, height } = BUBBLE;
  const bottom = top + height;
  return (
    <svg
      ref={picture}
      // As wide as the bubble too, so the layout centres what shows.
      viewBox={`0 0 ${Math.max(drawn.hi.width, left + wide + 1)} ${FRAME.height}`}
      aria-hidden
      data-wave={wave}
      onAnimationEnd={(e) => {
        if (e.animationName === "mascot-wave") ended();
      }}
      // His arm swings past the frame.
      className={cn("shrink-0 overflow-visible select-none", className)}
    >
      <Standing pose="hi" />
      <g className="mascot-bubble">
        <path
          d={`M${left + 5} ${bottom - 3} L${left - 2} ${bottom + 9} L${left + 14} ${bottom - 1} Z`}
          className="fill-white stroke-slate-300"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        <rect
          x={left}
          y={top}
          width={wide}
          height={height}
          rx={height / 2}
          className="fill-white stroke-slate-300"
          strokeWidth={1.5}
        />
        {/* The tail's seam under the bubble's edge. */}
        <path
          d={`M${left + 6} ${bottom - 2.5} L${left + 13} ${bottom - 1}`}
          className="stroke-white"
          strokeWidth={2.5}
        />
        <text
          ref={text}
          x={left + wide / 2}
          y={top + height / 2}
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-slate-800 text-[15px] font-bold"
        >
          {word}
        </text>
      </g>
    </svg>
  );
}
