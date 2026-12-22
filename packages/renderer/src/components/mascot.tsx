// Arroxy's mascot, the brand's character, in the pose that fits the moment:
// saying hi where nothing is happening yet, running while downloads run,
// thinking while the user chooses, cheering when everything is done, with a
// heart where Arroxy asks for feedback or support, and in full while Arroxy
// starts or stops; never beside a failure (DESIGN.md, Components).  Always
// decoration beside words that say the same, so it has no alt text.  The
// moods of a download's wait for its site, which move, are wait-picture/.
import { useLayoutEffect, useRef, useState } from "react";
import choosing from "@/assets/mascot/choosing.png";
import downloading from "@/assets/mascot/downloading.png";
import finished from "@/assets/mascot/finished.png";
import hi from "@/assets/mascot/hi.png";
import love from "@/assets/mascot/love.png";
import main from "@/assets/mascot/main.png";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";

const poses = { choosing, downloading, finished, hi, love, main } as const;
export type Pose = keyof typeof poses;

export function Mascot({ pose, className }: { pose: Pose; className?: string }) {
  if (pose === "hi") return <Waving className={className} />;
  return (
    <img
      src={poses[pose]}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("shrink-0 object-contain select-none", className)}
    />
  );
}

// The waving picture's size, and where its speech bubble starts: words are
// never drawn into a picture, so the greeting is text in the window's
// language, in a bubble as wide as the word, scaled with the picture.
const W = 136;
const H = 127;
const BUBBLE = { x: 89, y: 11, height: 28, pad: 9 };

function Waving({ className }: { className?: string | undefined }) {
  const x = useText();
  const word = x.t("app.hi");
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
      // As wide as the bubble too, so the layout centres what shows.
      viewBox={`0 0 ${Math.max(W, left + wide + 1)} ${H}`}
      aria-hidden
      className={cn("shrink-0 select-none", className)}
    >
      <image href={hi} width={W} height={H} />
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
    </svg>
  );
}
