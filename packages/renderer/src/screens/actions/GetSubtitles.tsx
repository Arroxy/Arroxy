// Get subtitles for a finished video, in the side pane: the languages, where
// they go and their format, as the choices a profile has for them, over what
// its download's profile says.  The video isn't downloaded again.  The pane
// stays open and says how it goes and what came of it, since no row in
// Downloads does, and takes another language after.
import { useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { noticeWhy } from "@arroxy/client/text";
import { Button } from "@/components/ui/button";
import { Pane } from "@/components/pane";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type Action, type Result, useResultNow, useStore, useStoreNow } from "@/store";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { useLayerName } from "@/screens/choices/words";
import { useAct, useActionText, useReveal } from "@/view/action";
import { beneathFrom, type Draft, type Key } from "@/view/choices";
import { actionDraft, actionNow } from "@/view/fileActions";
import { windowName } from "@/view/language";
import { useGo } from "@/view/nav";
import { pasteMixed } from "@/view/paste";
import { usePlanWait } from "@/view/plan";
import { slotOf } from "@/view/slots";
import { insideSwitch } from "@/view/subtitlesWhere";

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const subtitleFiles = (r: Result) => r.files.filter((f) => f.output === "subtitles");

export function GetSubtitles({
  action: opened,
  result: read,
  onClose,
}: {
  action: Action;
  result: Result;
  onClose: () => void;
}) {
  const live = useResultNow(read.ref.id);
  const going = live?.transcriptGetting;
  // While they are got the result lists its Stop in the action's place.
  const now = actionNow(opened.code, { action: opened, result: read }, live);
  const { action, result } = now;
  const why = going === undefined ? now.why : undefined;
  const x = useText();
  const s = useStore();
  const store = useStoreNow();
  const act = useAct();
  const go = useGo();
  const reveal = useReveal();
  const label = useActionText();
  const { fills, ready, replaces, editor } = useAsk(action);
  // What the result had at the press; `ended` once what was asked is over.
  const [before, setBefore] = useState<Result>();
  const [ended, setEnded] = useState(false);
  const seen = useRef(false);
  useEffect(() => {
    if (going !== undefined) seen.current = true;
    else if (seen.current) {
      seen.current = false;
      setEnded(true);
    }
  }, [going]);
  const send = async () => {
    setEnded(false);
    setBefore(result);
    const sent = await s.send(action, fills);
    // Refused, or its file went away meanwhile, which the note says.
    if (sent?.results?.[0]?.outcome !== "changed") return setBefore(undefined);
    // One over before the window heard that it began.
    const after = await store().getResult(result.ref.id);
    if (after.transcriptGetting === undefined) setEnded(true);
    else seen.current = true;
  };
  const stop = result.actions.find((a) => a.code === "stop_text");
  const hold = going?.wait?._tag === "held" ? going.wait.hold : undefined;
  return (
    <Pane
      title={label(action)}
      context={<span className="truncate">{result.message}</span>}
      closeLabel={x.t("actionPane.close")}
      onClose={onClose}
      note={
        <span aria-live="polite">
          {why === undefined
            ? x.t(replaces ? "getSubtitles.noteInside" : "getSubtitles.note")
            : x.t(`actionPane.notNow.${why}`, { defaultValue: x.t("actionPane.notNow.any") })}
        </span>
      }
      actions={
        <Button
          size="sm"
          disabled={why !== undefined || going !== undefined || !ready}
          onClick={() => void send()}
        >
          {label(action)}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-3 text-sm">
        {going !== undefined ? (
          <div className="flex items-center gap-3 rounded-lg border p-3" role="status">
            <Spinner />
            <span className="min-w-0 flex-1">
              {x.t("getSubtitles.getting")}
              {hold ? (
                <span className="block text-xs text-muted-foreground">{x.code("hold", hold)}</span>
              ) : null}
            </span>
            {stop ? (
              <Button
                size="sm"
                variant="outline"
                aria-label={label(stop)}
                onClick={() => void act(stop)}
              >
                {x.t("details.transcript.stop")}
              </Button>
            ) : null}
          </div>
        ) : ended && before !== undefined ? (
          <Came
            before={before}
            result={result}
            onShow={(path) => void reveal(path)}
            onRead={() => result.task && go("queue", { task: result.task.id, tab: "transcript" })}
          />
        ) : null}
        {editor}
      </div>
    </Pane>
  );
}

/** The same for several downloads, whose finished videos all go on as one: Downloads' line says how it goes, so the pane closes once they are asked for. */
export function GetSubtitlesOfSeveral({
  action,
  onClose,
}: {
  action: Action;
  onClose: () => void;
}) {
  const x = useText();
  const act = useAct();
  const store = useStoreNow();
  const label = useActionText();
  const count = action.reach?.count ?? 1;
  const { fills, ready, replaces, editor } = useAsk(action, count);
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    const sent = await act(action, fills).finally(() => setSending(false));
    if (sent === undefined) return;
    // They may all have come before the line in Downloads shows.
    if (sent.results?.[0]?.outcome === "changed")
      store().toast({ key: "toast.gettingSubtitles", values: { count } });
    onClose();
  };
  return (
    <Pane
      title={label(action)}
      context={<span className="truncate">{x.t("getSubtitles.reach", { count })}</span>}
      closeLabel={x.t("actionPane.close")}
      onClose={onClose}
      note={x.t(replaces ? "getSubtitles.noteSeveralInside" : "getSubtitles.noteSeveral")}
      actions={
        <Button size="sm" disabled={!ready || sending} onClick={() => void send()}>
          {label(action)}
        </Button>
      }
    >
      <div className="p-3 text-sm">{editor}</div>
    </Pane>
  );
}

// The choices to ask with, over what the downloads' profiles say, what they
// fill in the action, and whether they replace each video's file.
function useAsk(action: Action, downloads = 1) {
  const layerName = useLayerName();
  const [draft, setDraft] = useState<Draft>({});
  const keys = (slotOf(action, "choices")?.keys ?? []) as ReadonlyArray<Key>;
  const asked = Object.fromEntries(
    Object.entries(draft).filter(([k]) => (keys as ReadonlyArray<string>).includes(k)),
  );
  const { fills, plan } = actionDraft(action, asked);
  // The answer before stands in while the next is on its way: an open list of languages stays
  // open from one tick to the next.
  const answer = usePlanWait(plan as never, undefined, true);
  // Several downloads may have been made with different profiles.
  const planned = answer.plan?.planned ?? [];
  const beneath = beneathFrom(
    answer,
    planned[0]?.choices,
    "add",
    layerName,
    planned.length > 1 ? pasteMixed(planned) : undefined,
  );
  const editor = (
    <ChoiceEditor
      values={draft}
      onChange={setDraft}
      beneath={beneath}
      // In the one row that says where they go, as in a profile.
      lead={keys.filter((k) => k !== insideSwitch)}
      acts={new Set(keys)}
      groups={[]}
      perInput
      oneItem
      search={false}
      downloads={downloads}
    />
  );
  const replaces = asked[insideSwitch] === true;
  return { fills, ready: beneath._tag !== "waiting", replaces, editor };
}

/** What came of the last press: the languages it put inside the video, the files beside it, the texts it kept, and what is missing with why. Nothing where someone stopped it. */
function Came({
  before,
  result,
  onShow,
  onRead,
}: {
  before: Result;
  result: Result;
  onShow: (path: string) => void;
  onRead: () => void;
}) {
  const x = useText();
  const had = new Set(subtitleFiles(before).map((f) => f.path));
  const files = subtitleFiles(result).filter((f) => !had.has(f.path));
  const put = (result.subtitlesInside ?? []).filter((l) => !before.subtitlesInside?.includes(l));
  const madeOf = (r: Result) => new Set((r.transcripts ?? []).map((t) => t.made));
  const kept = [...madeOf(result)].some((m) => !madeOf(before).has(m));
  const missing =
    result.transcriptChecked?.at === before.transcriptChecked?.at
      ? undefined
      : result.transcriptChecked;
  if (files.length + put.length === 0 && !kept && missing === undefined) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3" role="status">
      {put.length === 0 ? null : (
        <p>
          {x.t("getSubtitles.inside", {
            languages: x
              .lists({ type: "conjunction" })
              .format(put.map((l) => windowName(l, x.lang))),
          })}
        </p>
      )}
      {files.map((f) => (
        <div key={f.path} className="flex items-center gap-2">
          <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {x.t("getSubtitles.saved", { name: fileName(f.path) })}
          </bdi>
          <Button size="sm" variant="outline" onClick={() => onShow(f.path)}>
            <FolderOpen aria-hidden />
            {x.t("details.transcript.show")}
          </Button>
        </div>
      ))}
      {files.length + put.length === 0 && kept ? (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1">{x.t("getSubtitles.kept")}</span>
          <Button size="sm" variant="outline" onClick={onRead}>
            {x.t("queue.showTranscript")}
          </Button>
        </div>
      ) : null}
      {missing === undefined ? null : (
        <p>
          <Missing checked={missing} />
        </p>
      )}
    </div>
  );
}

/** Why the last asking didn't bring all it was asked for, in sentences. */
export function Missing({ checked }: { checked: NonNullable<Result["transcriptChecked"]> }) {
  const x = useText();
  const failure = noticeWhy({ params: { reason: checked.failure } });
  const named = (of: ReadonlyArray<string> = []) =>
    of.length === 0
      ? undefined
      : x.lists({ type: "conjunction" }).format(of.map((l) => windowName(l, x.lang)));
  const languages = named(checked.languages);
  const notSent = named(checked.notSent);
  const unsent =
    notSent === undefined ? undefined : x.t("getSubtitles.notSent", { languages: notSent });
  const said = [
    checked.reason === "no_language"
      ? undefined
      : checked.reason === "had"
        ? x.t("getSubtitles.nothing")
        : checked.reason === "not_inside"
          ? x.t("getSubtitles.notInside")
          : checked.reason === "failed"
            ? notSent === undefined
              ? x.t("getSubtitles.failed")
              : unsent
            : x.t(`details.transcript.why.${checked.reason}`, {
                defaultValue: x.t("getSubtitles.failed"),
              }),
    failure && "reason" in failure ? x.code(failure.kind, failure.reason) : undefined,
    checked.reason === "failed" ? undefined : unsent,
    languages === undefined ? undefined : x.t("getSubtitles.noLanguage", { languages }),
  ];
  return said.filter((t) => t !== undefined).join(" ");
}
