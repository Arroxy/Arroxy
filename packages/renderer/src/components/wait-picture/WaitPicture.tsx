// What a download stuck at its site shows: the mascot in the wait's mood, in
// a ring that fills until Arroxy tries again, with the time left on it
// (DESIGN.md, Components).  Decoration: the card's words say the same, and the
// time is a sentence for a screen reader.
//
// He moves only while someone can see him, and not under reduced motion.
import {
  type CSSProperties,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";
import { formatWait } from "@/lib/format";
import { useText } from "@/i18n";
import { useReducedMotion } from "@/lib/reducedMotion";
import { cn } from "@/lib/utils";
import { filledOf, type Rounds } from "@/view/siteWait";
import {
  Body,
  BotSign,
  Defs,
  Door,
  Feet,
  HuggedPillow,
  type Ids,
  Knock,
  Mitten,
  places,
  Snore,
  TALL,
  Tick,
} from "./drawing";
import { AsleepEyes, Cheek, Lid, Mouth, Pupil, type Turn, turnsTo, White } from "./face";
import { acting, type Mood, type Pose, stillOf } from "./script";
import { SiteMark } from "./SiteMark";
import "./wait-picture.css";

// Each mood's frame in the drawing's pixels, his height on the screen, and
// the nudge that centres him by eye.
const moods = {
  nap: { box: [-16, -48, 446, 460], size: 132, nudge: "translate-x-[9px]" },
  door: { box: [-16, -20, 628, 432], size: 105, nudge: "-translate-x-px" },
  bot: { box: [-16, -20, 638, 432], size: 103, nudge: "translate-x-px" },
} as const;

/** Whether the element can be seen: scrolled into view, in a window that shows. */
function useSeen(ref: RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let inView = false;
    const tell = () => setSeen(inView && document.visibilityState === "visible");
    const watch = new IntersectionObserver((es) => {
      inView = es.at(-1)?.isIntersecting ?? false;
      tell();
    });
    watch.observe(el);
    document.addEventListener("visibilitychange", tell);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", tell);
    };
  }, [ref]);
  return seen;
}

/** The pose he is in: acting while he `moves`, else still. */
function usePose(mood: Mood, trying: boolean, moves: boolean): Pose {
  const [pose, setPose] = useState<Pose>();
  useEffect(() => {
    if (!moves) return void setPose(undefined);
    const frames = acting(mood, trying);
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const { ms, pose } = frames.next().value;
      setPose(pose);
      timer = setTimeout(step, ms);
    };
    step();
    return () => clearTimeout(timer);
  }, [mood, trying, moves]);
  return pose ?? stillOf(mood, trying);
}

/** The time now, read again as often as a countdown to `next` changes. */
function useCountdown(next: string | undefined) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const now = Date.now();
  const left = next === undefined ? 0 : Date.parse(next) - now;
  useEffect(() => {
    if (!(left > 0)) return;
    // Its last minute counts whole seconds; before it, the ring moves too little to see sooner.
    const wait = left > 70_000 ? 10_000 : left % 1000 || 1000;
    const timer = setTimeout(again, wait + 5);
    return () => clearTimeout(timer);
  });
  return now;
}

const tryingKeys = {
  nap: "details.wait.looking",
  door: "details.wait.knocking",
  bot: "details.wait.trying",
} as const;

export function WaitPicture({
  mood,
  trying,
  rounds,
  site,
}: {
  mood: Mood;
  /** Whether Arroxy tries now. */
  trying: boolean;
  rounds: Rounds | undefined;
  /** The site's key. */
  site: string;
}) {
  const x = useText();
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const lessMotion = useReducedMotion();
  const pose = usePose(mood, trying, seen && !lessMotion);
  const next = trying ? undefined : rounds?.next;
  const now = useCountdown(next);
  const left = next === undefined ? undefined : formatWait(x.lang, next, now);
  const says = trying
    ? { pill: x.t(tryingKeys[mood]) }
    : next === undefined
      ? undefined
      : left === undefined
        ? { pill: x.t("details.wait.soon") }
        : {
            pill: left,
            whole: x.t(mood === "nap" ? "details.wait.checksIn" : "details.wait.triesIn", {
              time: left,
            }),
          };
  const filled = filledOf(rounds, trying, now);
  return (
    <div
      ref={ref}
      className={cn("relative grid size-53 shrink-0 place-items-center", says && "mb-1")}
    >
      {/* The ring is his frame, so it stays, empty, where nothing counts down. */}
      <svg viewBox="0 0 212 212" aria-hidden className="absolute inset-0 -rotate-90">
        <circle cx={106} cy={106} r={97} className="fill-primary/8 dark:fill-primary/12" />
        <circle
          cx={106}
          cy={106}
          r={102}
          fill="none"
          strokeWidth={5}
          className="stroke-border forced-colors:stroke-[CanvasText] forced-colors:[stroke-width:1px]"
        />
        {filled > 0 ? (
          <circle
            cx={106}
            cy={106}
            r={102}
            fill="none"
            strokeWidth={5}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${filled * 100} 200`}
            className="stroke-primary forced-colors:stroke-[Highlight]"
          />
        ) : null}
      </svg>
      <Scene mood={mood} pose={pose} site={site} />
      {says ? (
        <span
          title={says.whole}
          className="absolute inset-x-0 -bottom-2 mx-auto w-fit max-w-full truncate rounded-full border bg-card px-3 py-0.5 text-[calc(0.8125rem*var(--text-scale,1))] leading-[calc(20/13)] font-semibold tabular-nums"
        >
          {says.whole ? (
            <>
              <span aria-hidden>{says.pill}</span>
              <span className="sr-only">{says.whole}</span>
            </>
          ) : (
            says.pill
          )}
        </span>
      ) : null}
    </div>
  );
}

/** The mascot in his mood, taking `pose`. */
function Scene({ mood, pose, site }: { mood: Mood; pose: Pose; site: string }) {
  const { box, size, nudge } = moods[mood];
  const [left, top, width, height] = box;
  const at = ([x, y]: readonly [number, number]) =>
    `${((x - left) / width) * 100}% ${((y - top) / height) * 100}%`;
  const [degrees, step] = pose.lean;
  const vars = {
    "--u": `${size / TALL}px`,
    // `--u`: one of the drawing's pixels, on the screen.
    "--wait-w": width,
    "--wait-h": height,
    "--wait-feet": at(places.feet),
    "--wait-tick": at(places.tick),
    "--lean": `translateX(calc(var(--u) * ${step})) rotate(${degrees}deg)`,
  } as CSSProperties;
  return (
    <div aria-hidden className={nudge}>
      <div
        className="wait-scene"
        style={vars}
        data-eyes={pose.eyes}
        data-mouth={pose.mouth}
        data-hand={pose.hand}
        data-tick={pose.tick}
        data-breathing={pose.breathing || undefined}
        data-hop={pose.hop || undefined}
      >
        <Parts mood={mood} site={site} />
      </div>
    </div>
  );
}

const sides = [0, 1] as const;

/** Every part of the scene, each that moves on a layer of its own; drawn once, since a pose only moves them. */
const Parts = memo(function Parts({ mood, site }: { mood: Mood; site: string }) {
  const x = useText();
  const own = useId();
  const id: Ids = (name) => `${own}${name}`;
  const { box } = moods[mood];
  const [left, top, width, height] = box;
  const layer = (name: string, drawing: ReactNode, turn?: Turn) => (
    <svg
      key={name}
      viewBox={box.join(" ")}
      className={name}
      style={
        turn && {
          transform: `translate(calc(var(--u) * ${turn.dx}), calc(var(--u) * ${turn.dy})) scale(${turn.sx}, ${turn.sy})`,
          transformOrigin: `${((turn.at[0] - left) / width) * 100}% ${((turn.at[1] - top) / height) * 100}%`,
        }
      }
    >
      {drawing}
    </svg>
  );
  // At the door and the sign he is turned to them; napping, there is nothing beside him.
  const turns = mood === "nap" ? undefined : turnsTo(mood === "door");
  const face = (...mouths: ReadonlyArray<Pose["mouth"]>) => (
    <>
      {sides.map((n) => layer(`wait-cheek-${n}`, <Cheek id={id} side={n} />, turns?.cheeks[n]))}
      <div className="wait-eyes">
        {sides.map((n) => layer(`wait-white-${n}`, <White id={id} side={n} />, turns?.eyes[n]))}
        {sides.map((n) => layer(`wait-pupil-${n}`, <Pupil id={id} side={n} />, turns?.pupils[n]))}
      </div>
      <div className="wait-lids">
        {sides.map((n) => layer(`wait-lid-${n}`, <Lid side={n} />, turns?.eyes[n]))}
      </div>
      {mouths.map((as) => layer(`wait-${as}`, <Mouth id={id} as={as} />, turns?.mouth))}
    </>
  );
  const body = layer("wait-torso", <Body id={id} turned={turns !== undefined} />);
  const feet = layer("wait-foot", <Feet id={id} />);
  const hold = layer("wait-hold", <Mitten id={id} at={[112, 322]} turn={4} />);
  const reach = layer("wait-reach", <Mitten id={id} at={[324, 250]} turn={-22} />);
  const scenes: Record<Mood, () => ReactNode> = {
    nap: () => (
      <>
        {feet}
        <div className="wait-body">
          {body}
          {face("breath", "smile")}
          {layer("wait-asleep", <AsleepEyes />)}
          {layer("wait-hold", <HuggedPillow id={id} />)}
        </div>
        {layer("wait-z", <Snore n={0} />)}
        {layer("wait-z wait-z-1", <Snore n={1} />)}
        {layer("wait-z wait-z-2", <Snore n={2} />)}
      </>
    ),
    door: () => (
      <>
        {layer(
          "wait-prop",
          <Door id={id}>
            <SiteMark site={site} name={site && x.name.site(site)} lang={x.lang} />
          </Door>,
        )}
        {feet}
        <div className="wait-body">
          {body}
          {face("worried", "oh")}
          {hold}
          {layer("wait-rest", <Mitten id={id} at={[246, 318]} turn={-6} flip />)}
          {reach}
        </div>
        {layer("wait-knock", <Knock />)}
      </>
    ),
    bot: () => (
      <>
        {layer("wait-prop", <BotSign id={id} />)}
        {layer("wait-tick", <Tick id={id} />)}
        {feet}
        <div className="wait-body">
          {body}
          {face("smile", "oh")}
          {hold}
          {reach}
        </div>
      </>
    ),
  };
  return (
    <>
      <svg>
        <Defs id={id} />
      </svg>
      {scenes[mood]()}
    </>
  );
});
