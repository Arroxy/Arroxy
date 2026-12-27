// The side panes of the loops: the app's own, each fed what its script
// (scenes.tsx) says stands in it.  A pane the app builds round a record the
// core must answer for, such as a question's, is put together here from the
// same parts, in the same order.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, ExternalLink, Play as PlayIcon } from "lucide-react";
import { lengthText } from "@arroxy/client/length";
import { StatusWords } from "@/components/coded";
import { mayPress } from "@/components/drawn-popups";
import { Pane, SplitButton } from "@/components/pane";
import { ToneIcon } from "@/components/task-bits";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useText } from "@/i18n";
import { useReducedMotion } from "@/lib/reducedMotion";
import { ActionPane } from "@/screens/actions/ActionPane";
import { QuestionView } from "@/screens/details/QuestionView";
import { figuresOf } from "@/screens/demo/Demo";
import { made } from "@/screens/demo/made";
import { Transcript } from "@/screens/details/Transcript";
import { PastePane } from "@/screens/queue/PasteOfSeveral";
import { SeveralLinksPane } from "@/screens/queue/SeveralLinks";
import { type Action, type Add, type Plan, type Result, type Task } from "@/store";
import { useActionText } from "@/view/action";
import { clearKept } from "@/view/kept";
import { statusOf } from "@/view/task";
import type { Frame, Thing } from "./scenes";

type PaneOf = NonNullable<Frame["pane"]>;
type Shows<K extends PaneOf["shows"]> = Extract<PaneOf, { shows: K }>;

const none = () => undefined;
const more = [{ key: "more", label: "", onClick: none }];

/** The header's link to the site, as a download's details have it. */
const AtSite = () => (
  <span className="grid size-7 shrink-0 place-items-center text-muted-foreground">
    <ExternalLink className="size-4" />
  </span>
);

const heights = [2160, 1440, 1080, 720] as const;
const codecs = [
  { code: "av1", container: "mp4", share: 0.8, to: 2160 },
  { code: "vp9", container: "webm", share: 1, to: 2160 },
  { code: "h264", container: "mp4", share: 1.3, to: 1080 },
] as const;
const PICKED = "1080-vp9";
const SOUND = 0.06;

type Question = Parameters<typeof QuestionView>[0]["q"];

/** The question a video's Choose first… asks, `size` bytes at 1080p: its name, its formats and its part. */
const questionOn = (task: string, { size, length }: Thing) => {
  const formats = [
    ...codecs.flatMap(({ code, container, share, to }) =>
      heights
        .filter((h) => h <= to)
        .map((h) => ({
          id: `${h}-${code}`,
          carries: ["picture"],
          container,
          height: h,
          width: (h * 16) / 9,
          pictureSize: h,
          frameRate: 30,
          videoCodec: code,
          size: Math.round(size * (1 - SOUND) * share * (h / 1080) ** 1.4),
        })),
    ),
    ...(["aac", "opus"] as const).map((code) => ({
      id: code,
      carries: ["sound"],
      container: code === "aac" ? "m4a" : "webm",
      audioCodec: code,
      bitrate: code === "aac" ? 128_000 : 160_000,
      size: Math.round(size * SOUND * (code === "aac" ? 0.8 : 1)),
    })),
  ];
  const asked = ["fileName", "quality.formats", "section.range"] as const;
  const answer = (code: "answer" | "answer_paused") => ({
    code,
    message: code,
    call: {
      _tag: "edit" as const,
      batch: [{ ref: { _tag: "task" as const, id: task }, patch: { choices: {} } }],
    },
    slots: asked.map((choice, prompt) => ({
      at: ["batch", 0, "patch", "choices", choice],
      need: "answer" as const,
      prompt,
    })),
  });
  return made<Question>({
    opened: "can-do",
    offer: {
      duration: length,
      formats,
      parts: [
        { id: "picture", kind: "picture" },
        { id: "sound", kind: "sound", original: true },
      ],
    },
    prompts: asked.map((choice) => ({
      _tag: "choice" as const,
      choice,
      ...(choice === "quality.formats"
        ? {
            options: ["opus", "aac"].map((format) => ({
              value: [{ format, parts: ["sound"] }],
              detail: { part: "sound" },
            })),
          }
        : {}),
    })),
    // Best takes what the site has, so there is nothing to convert.
    unasked: [{ choice: "convert.missing", actsWhile: [] }],
    answer: answer("answer"),
    actions: [answer("answer_paused")],
  });
};
/** What the core plans of that question's answer, given the `part` it holds. */
export const plannedOf = (
  { title, size, length = 0 }: Thing,
  part: { readonly from?: number; readonly to?: number } | undefined,
) =>
  made<Plan["planned"][number]>({
    offer: "task",
    choices: {},
    names: [{ output: "media", stem: title, ending: "webm" }],
    picks: [
      {
        part: "picture",
        kind: "picture",
        format: PICKED,
        reasons: [{ code: "height_cap", choice: "quality.height", verdict: "met", decided: true }],
      },
      { part: "sound", kind: "sound", format: "opus" },
    ],
    size: {
      bytes: Math.round(part ? (size * ((part.to ?? length) - (part.from ?? 0))) / length : size),
    },
    actions: [],
  });

/** Types `text` into `input`, as a person does. */
const type = (input: HTMLInputElement | null | undefined, text: string) => {
  if (!input || input.value === text) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/** What Choose first… opens: the app's own question about `of`, answered as the script says. */
function Choose({ of, to, part }: Shows<"choose">) {
  const x = useText();
  const less = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const task = `can-do-${of.id}`;
  const question = useMemo(
    () => questionOn(task, of),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the loop makes `of` anew at each step
    [task, x.lang],
  );
  // Its picks outlive the pane, and each round of the loop starts with none.
  useState(() => clearKept(`answer.${task}.`));
  useLayoutEffect(() => {
    const [from, end] = ["from", "to"].map((edge) =>
      box.current?.querySelector<HTMLInputElement>(`input[id$="-${edge}"]`),
    );
    if (!part) return;
    // Its fields are there once Pick a part… is pressed; the edges on the timeline follow them.
    if (!from) {
      const pick = x.t("question.section.pick");
      if (mayPress())
        [...(box.current?.querySelectorAll("button") ?? [])]
          .find((b) => b.textContent === pick)
          ?.click();
      return;
    }
    if (part.from > 0) type(from, lengthText(part.from));
    if (part.to < of.length!) type(end, lengthText(part.to));
  });
  // Down to the part's own row, and to its timeline once that has opened, as a person scrolls there.
  const down = useRef(0);
  useLayoutEffect(() => {
    const body = box.current?.querySelector("[data-pane] > header + div");
    const top = to === "part" && body ? body.scrollHeight : 0;
    if (top === down.current) return;
    down.current = top;
    body?.scrollTo({ top, behavior: less ? "auto" : "smooth" });
  });
  return (
    <div ref={box} className="contents">
      <QuestionView
        q={question}
        keep={task}
        revision="1"
        waits={false}
        onDone={none}
        onSending={none}
        frame={(body, foot) => (
          <Pane
            title={of.title}
            context={x.joined([of.by, x.length(of.length!)])}
            extra={<AtSite />}
            closeLabel={x.t("details.close")}
            onClose={none}
            note={foot?.note}
            actions={foot?.actions}
          >
            {body}
          </Pane>
        )}
      />
    </div>
  );
}

/** What Look up opens: the links pasted together, each looked up. */
function Pasted({ links }: { links: ReadonlyArray<Task> }) {
  const x = useText();
  const paste = useMemo(
    () =>
      made<ReadonlyArray<Add>>([
        {
          ref: { _tag: "add", key: "can-do" },
          added: { at: new Date().toISOString() },
          spec: { inputs: links.map((t) => t.input) },
        },
      ]),
    [links],
  );
  const count = links.length;
  return (
    <PastePane
      paste={paste}
      rows={links}
      reading={false}
      known
      figures={figuresOf(count)}
      notAdded={[]}
      kinds={new Map()}
      verdicts={new Map()}
      show={none}
      had={new Set()}
      shown={undefined}
      onChoose={none}
      onEdit={none}
      onElsewhere={none}
      onClose={none}
      foot={
        <SplitButton
          label={
            <>
              <Download aria-hidden />
              {x.t("add.download", { count, changes: 0 })}
            </>
          }
          onClick={none}
          more={more}
          moreLabel=""
        />
      }
    />
  );
}

/** What a finished video's file can be made into, in the core's order, with the choices each asks (the core's `kindUses.ts`). */
const onFile = {
  trim: { outcome: "copy", keys: ["section.range", "cut"] },
  extract_audio: { outcome: "copy", keys: ["container.audio", "audioBitrate", "loudness"] },
  convert: { outcome: "copy", keys: ["quality.codec", "convert.quality", "convert.speed"] },
  loudness: { outcome: "in_place", keys: ["loudness"] },
  change_container: { outcome: "in_place", keys: ["container.video"] },
  embed: {
    outcome: "in_place",
    keys: ["embed.subtitles", "embed.showSubtitles", "embed.chapters", "embed.tags", "embed.cover"],
  },
} as const;
const actionOf = (code: keyof typeof onFile) =>
  made<Action>({
    code,
    message: code,
    outcome: onFile[code].outcome,
    call: {
      _tag: "add",
      inputs: [{ _tag: "result", id: "can-do" }],
      choices: code === "extract_audio" ? { kind: "audio", loudness: "off" } : {},
    },
    slots: [{ at: ["choices"], need: "choices", keys: onFile[code].keys }],
  });
/** What the finished video `id` made, as the core sends it: its file, what can be done with it, and its words in `language`. */
export const resultOf = (id: string, language: string) =>
  made<Result>({
    ref: { _tag: "result", id },
    revision: "1",
    state: "present",
    files: [],
    actions: (
      ["trim", "extract_audio", "convert", "loudness", "change_container", "embed"] as const
    ).map(actionOf),
    transcripts: [
      {
        source: "uploaded",
        language,
        inSpokenLanguage: true,
        made: new Date().toISOString(),
        current: true,
        duration: 95_000,
      },
    ],
  });

/** A finished download's transcript, read in its details. */
function Details({ t, find }: { t: Task; find: string }) {
  const x = useText();
  const label = useActionText();
  // The words are typed into the pane's own find box, as a person types them.
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () => type(box.current?.querySelector<HTMLInputElement>("input[type=search]"), find),
    [find],
  );
  const result = useMemo(() => resultOf("can-do", x.lang), [x.lang]);
  const s = statusOf(t, "pane");
  return (
    <Pane
      title={t.name}
      context={x.joined([
        t.summary?.by,
        t.summary?.duration === undefined ? undefined : x.length(t.summary.duration),
      ])}
      extra={<AtSite />}
      closeLabel={x.t("details.close")}
      onClose={none}
      actions={
        <SplitButton
          label={
            <>
              <PlayIcon aria-hidden />
              {label(made<Action>({ code: "open_file", message: "Open" }))}
            </>
          }
          onClick={none}
          more={more}
          moreLabel=""
        />
      }
    >
      <div ref={box} className="flex flex-col gap-4 p-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <ToneIcon tone={s.tone} />
          <StatusWords s={s} />
        </p>
        <Tabs value="transcript">
          <TabsList>
            {(["files", "choices", "steps", "transcript"] as const).map((tab) => (
              <TabsTrigger key={tab} value={tab}>
                {x.t(`details.tab.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Transcript result={result} />
      </div>
    </Pane>
  );
}

/** The side pane `pane` says; `taskOf` draws one of the loops' downloads as the core would send it. */
export function Side({
  pane,
  lookedUp,
  done,
}: {
  pane: PaneOf;
  lookedUp: (of: Thing) => Task;
  done: (of: Thing) => Task;
}) {
  const x = useText();
  const links = pane.shows === "pasted" ? pane.links : undefined;
  const key = links?.map((l) => l.id).join(" ");
  const rows = useMemo(
    () => (links ?? []).map((l, i) => ({ ...lookedUp(l), inputIndex: i }) as Task),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `links`
    [key],
  );
  switch (pane.shows) {
    case "several":
      return (
        <SeveralLinksPane
          draft={{
            text: pane.text,
            files: [],
            turned: Object.fromEntries(pane.links.map((l) => [l, true])),
          }}
          setDraft={none}
          waiting={0}
          waitingNames={false}
          looking={false}
          caret={undefined}
          onCaret={none}
          onLookUp={async () => {}}
          onClose={none}
          show={none}
        />
      );
    case "pasted":
      return <Pasted links={rows} />;
    case "choose":
      return <Choose {...pane} />;
    case "extract":
      return (
        <ActionPane
          action={actionOf("extract_audio")}
          result={{
            ...resultOf("can-do", x.lang),
            ...made<Pick<Result, "files">>({
              files: [{ output: "media", path: `${pane.of.title}.webm` }],
            }),
          }}
          onClose={none}
        />
      );
    case "transcript":
      return <Details t={done(pane.of)} find={pane.find} />;
  }
}
