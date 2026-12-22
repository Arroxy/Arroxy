// What a frame's policy enables for a destination, which only the frame
// itself can say (clientHints.ts, `frame`): each frame is asked once per
// document, as soon as its document commits and again by a request that
// finds no answer, and the answer stands for the frame's later requests
// until its next document commits.  A request waits `waitMs` at most: a frame whose thread
// waits for that very request, as a synchronous one, can't answer meanwhile,
// and no request says whether it is one.  An answer that comes after a
// request stopped waiting is still kept, so under load only a frame's first
// requests, sent before its thread is first free after the commit, go
// without what it enables.  Plain Node: no Electron import.

/** A frame as the asking needs it. */
export interface AskedFrame {
  // The frame's place in its page, whose document a navigation replaces.
  readonly node: number;
  readonly url: string;
  // Runs a script in the frame's page, answering what it evaluates to.
  readonly run: (script: string) => Promise<unknown>;
}

// Each feature's allowlist, as the frame's `document.featurePolicy` gives it:
// `*`, or the origins it enables the feature for, each maybe with a `*.`
// before its host, as `https://*.cdn.test`.
type Allowlists = Readonly<Record<string, ReadonlyArray<string> | undefined>>;

// Whether an allowlist's entry takes the origin `to`, as Chromium matches
// one: every origin, the same origin, or with `*.`, any origin of the same
// scheme and port whose host is below that host, never the host itself.
const takes = (entry: string, to: string): boolean => {
  if (entry === "*" || entry === to) return true;
  if (!entry.includes("://*.")) return false;
  try {
    const e = new URL(entry);
    const t = new URL(to);
    const below = e.hostname.slice(1);
    return (
      e.protocol === t.protocol &&
      e.port === t.port &&
      t.hostname.endsWith(below) &&
      t.hostname.length > below.length
    );
  } catch {
    return false;
  }
};

export interface FrameAnswers {
  /**
   * A frame's document committed: what its last one enabled no longer
   * stands, and it is asked now, so its requests find the answer.
   */
  readonly committed: (frame: AskedFrame) => void;
  /**
   * Which of `features` the frame enables for the origin `to`; undefined
   * when it didn't answer within the wait.
   */
  readonly enabled: (
    frame: AskedFrame,
    features: ReadonlyArray<string>,
    to: string,
  ) => Promise<ReadonlySet<string> | undefined>;
}

/** Asks frames about `features`, every feature a request may need. */
export const frameAnswers = (features: ReadonlyArray<string>, waitMs: number): FrameAnswers => {
  const script = `Object.fromEntries(${JSON.stringify(features)}.map((f) => [f, document.featurePolicy.getAllowlistForFeature(f)]))`;
  const known = new Map<number, { url: string; answer: Promise<Allowlists | undefined> }>();
  const ask = (frame: AskedFrame) => {
    const had = known.get(frame.node);
    if (had !== undefined && had.url === frame.url) return had.answer;
    const answer = frame.run(script).then(
      (lists) => lists as Allowlists,
      () => undefined,
    );
    const entry = { url: frame.url, answer };
    known.set(frame.node, entry);
    // A frame that couldn't answer, such as one gone, is asked again next time.
    void answer.then((lists) => {
      if (lists === undefined && known.get(frame.node) === entry) known.delete(frame.node);
    });
    for (const k of known.keys()) {
      if (known.size <= 256) break;
      known.delete(k);
    }
    return answer;
  };
  return {
    // Asked afresh: an old document's request may have asked at the same address.
    committed: (frame) => {
      known.delete(frame.node);
      void ask(frame);
    },
    enabled: (frame, asked, to) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<undefined>((r) => (timer = setTimeout(r, waitMs, undefined)));
      return Promise.race([ask(frame), late])
        .then((lists) =>
          lists === undefined
            ? undefined
            : new Set(asked.filter((f) => (lists[f] ?? []).some((entry) => takes(entry, to)))),
        )
        .finally(() => clearTimeout(timer));
    },
  };
};
