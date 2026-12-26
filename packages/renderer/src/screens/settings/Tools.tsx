// Settings' tools: each tool Arroxy runs, as the core's queue record lists
// it, or the user's own file in its place; the core's notices about
// it, with their fixes, such as the command that installs the user's own
// a download that sets it up or updates it, with its progress, or
// that waits for downloads to resume, with Resume; and the ways to make a
// file the user's own: one the core found on its computer, or one the user
// chooses there. A file is set only after a dry run has shown what running
// it costs. Then the user's own keys for the sites whose downloader shares one.
import { useState } from "react";
import { codeKey } from "@arroxy/client/text";
import { noInstallReasons } from "@arroxy/contract/outcomes";
import { Check, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Group, Row } from "@/components/page";
import { NoticeLine, type NoticeShown } from "@/components/notice";
import { DownloadProgress } from "@/components/download-progress";
import { type Action, type Setting, type WriteReport, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAct, useActionText } from "@/view/action";
import { usePick, type Used } from "@/view/pick";
import { reportNotices } from "@/view/report";
import { unsaved, unsavedBy, unsavedIn, type Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { SiteKeys } from "./SiteKeys";

// The tool an action such as use_found_tool is for.
const toolOf = (o: { readonly params?: unknown }) => {
  const t = (o.params as { readonly tool?: unknown } | undefined)?.tool;
  return typeof t === "string" ? t : undefined;
};
const own = "tools.";

// A file about to be made the user's own: what the dry run said it costs,
// and the write that sets it.
type Trial = {
  readonly notices: ReadonlyArray<NoticeShown>;
  readonly set: () => Promise<WriteReport | undefined>;
};

export function Tools() {
  const s = useStore();
  const x = useText();
  const q = s.queue;
  // Every tool a user's own file can stand in for, in the core's order, so
  // a row stays put as its state changes; then any other the record lists,
  // a notice is about, such as one with no build for this computer, or an
  // action names, such as one found that the list doesn't carry.
  const names = [
    ...new Set([
      ...s.settings.flatMap((r) =>
        r.ref.key.startsWith(own) ? [r.ref.key.slice(own.length)] : [],
      ),
      ...q.tools.map((t) => t.tool),
      ...q.notices.flatMap((n) => n.tool ?? []),
      ...q.actions.flatMap((a) => (a.code === "use_found_tool" ? (toolOf(a) ?? []) : [])),
    ]),
  ];
  return (
    <Group title={x.t("settings.tools")} hint={x.t("settings.toolsHint")}>
      {names.map((tool) => (
        <ToolLine key={tool} tool={tool} />
      ))}
      <SiteKeys />
    </Group>
  );
}

function ToolLine({ tool }: { tool: string }) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const pick = usePick();
  const q = s.queue;
  const row = q.tools.find((t) => t.tool === tool);
  const setting: Setting | undefined = s.settings.find((r) => r.ref.key === `${own}${tool}`);
  const name = x.name.tool(tool);
  const [trial, setTrial] = useState<Trial>();
  const [problem, setProblem] = useState<Unsaved>();
  // The core's notices about the tool, such as why it can't be set up or
  // what the user's own costs, with their fixes.
  const told = q.notices.filter((n) => n.tool === tool);
  const found = q.actions.filter((a) => a.code === "use_found_tool" && toolOf(a) === tool);
  // Asks the core what making a file the user's own would cost: the trial
  // with the write that sets it, or why the core wouldn't; `dry` and `set`
  // send the same write.
  const dryRun = async (
    dry: () => Promise<WriteReport | undefined>,
    set: (dried: WriteReport | undefined) => Promise<WriteReport | undefined>,
  ): Promise<Used<Trial>> => {
    try {
      const r = await dry();
      const no = unsavedIn(r);
      return no ? { unsaved: no } : { done: { notices: reportNotices(r), set: () => set(r) } };
    } catch (e) {
      return { unsaved: unsavedBy(e) };
    }
  };
  // Shows what a trial came to: its cost to confirm, or why not.
  const show = (used: Used<Trial> | undefined) => {
    if (used === undefined) return;
    if ("unsaved" in used) setProblem(used.unsaved);
    else setTrial(used.done);
  };
  const pickFound = (a: Action) => {
    setProblem(undefined);
    setTrial(undefined);
    void dryRun(
      () => s.send(a, [], { dryRun: true }),
      () => s.send(a),
    ).then(show);
  };
  // A typed path the core refuses keeps its dialog open, saying why.
  const choose = () => {
    if (!setting) return;
    setProblem(undefined);
    setTrial(undefined);
    const item = (file: string, revision: string | undefined) => ({
      ref: setting.ref,
      patch: { value: file },
      ...(revision === undefined ? {} : { revision }),
    });
    void pick("file", x.t("settings.toolChooseTitle", { tool: name }), {
      ...(typeof setting.spec.value === "string" ? { at: setting.spec.value } : {}),
      use: (file) =>
        dryRun(
          () => s.edit([item(file, setting.revision) as never], { dryRun: true }),
          // The revision the dry run read, so a change meanwhile isn't overwritten.
          (dried) => s.edit([item(file, dried?.results[0]?.revision) as never]),
        ),
    }).then(show);
  };
  const confirm = async () => {
    if (!trial) return;
    const done = await unsaved(trial.set());
    setTrial(undefined);
    if (done) setProblem(done);
  };
  const fixed = setting?.managedBy !== undefined || setting?.notBuilt !== undefined;
  const progress = row?.progress;
  // A download Host may not make while the queue is paused goes on
  // once the queue resumes, which is the queue's own action.
  const resume =
    row?.state === "update_held" || row?.state === "setup_held"
      ? q.actions.find((a) => a.code === "resume_downloads")
      : undefined;
  // What the tool does, on a row with nothing to tell: a notice takes its
  // line, so what needs the user stays right under the name.
  const about = told.length === 0 ? x.name.about(tool) : undefined;
  return (
    <Row
      label={name}
      also={`${x.name.about(tool) ?? ""} ${x.t("settings.also.tools")}`}
      hint={
        <>
          {about ? <span className="block">{about}</span> : null}
          {row?.path ? (
            <span className="block" dir="auto" title={x.name.ownPath(row.path)}>
              {row.version
                ? x.t("settings.toolOwnVersion", {
                    version: row.version,
                    path: x.name.homeShort(row.path),
                  })
                : x.t("settings.toolOwn", { path: x.name.homeShort(row.path) })}
            </span>
          ) : row?.version ? (
            <span className="block">{x.t("settings.toolVersion", { version: row.version })}</span>
          ) : null}
          {row?.newest && (row.state === "updating" || row.state === "setting_up") ? (
            <span className="block">
              {x.t("settings.toolDownloading", { version: row.newest })}
            </span>
          ) : row?.newest && row.newest !== row.version ? (
            // A newer build of the same release reads as the one that runs, so it isn't named.
            <span className="block">
              {x.t(row.version ? "settings.toolNewest" : "settings.toolToSetUp", {
                version: row.newest,
              })}
            </span>
          ) : null}
          <DownloadProgress
            progress={progress}
            label={
              row?.newest
                ? x.t("settings.toolDownloadingOf", { tool: name, version: row.newest })
                : name
            }
          />
          {told.map((n) => (
            <NoticeLine key={n.id} n={n} className="mt-1 text-xs text-foreground">
              {/* Under the words that say why Arroxy's own can't run. */}
              {n.noInstall ? (
                <span className="text-muted-foreground">
                  {x.t(codeKey("value", `NoInstall.${n.noInstall}`), {
                    // A reason a newer core gives reads as its code.
                    defaultValue:
                      noInstallReasons[n.noInstall as keyof typeof noInstallReasons] ?? n.noInstall,
                  })}
                </span>
              ) : null}
            </NoticeLine>
          ))}
          {resume ? (
            <span className="mt-1 flex flex-col items-start gap-1">
              <span>{x.t("settings.toolPaused")}</span>
              <Button size="xs" variant="outline" onClick={() => void act(resume)}>
                {label(resume)}
              </Button>
            </span>
          ) : null}
          {found.map((a) => (
            <span key={a.code + label(a)} className="mt-1 flex">
              {/* A path is long: the label wraps anywhere rather than overflow. */}
              <Button
                size="xs"
                variant="outline"
                className="h-auto min-h-6 min-w-0 shrink py-1 text-start font-normal whitespace-normal [overflow-wrap:anywhere]"
                disabled={fixed}
                onClick={() => pickFound(a)}
              >
                {label(a)}
              </Button>
            </span>
          ))}
          {setting?.notBuilt || setting?.managedBy ? (
            <span className="block">
              {setting.notBuilt
                ? x.t("settings.notBuilt")
                : x.t("settings.managed", { owner: setting.managedBy })}
            </span>
          ) : null}
          {problem ? <UnsavedLine why={problem} /> : null}
          {trial ? (
            <span
              role="group"
              aria-label={x.t("settings.toolTrial", { tool: name })}
              data-ground="box"
              className="mt-2 flex flex-col gap-2 rounded-md border bg-background p-2 text-foreground"
            >
              {trial.notices.map((n) => (
                <NoticeLine key={n.id} n={n} />
              ))}
              <span className="flex gap-2">
                <Button size="xs" onClick={() => void confirm()}>
                  {x.t("settings.toolUse", { tool: name })}
                </Button>
                <Button size="xs" variant="outline" onClick={() => setTrial(undefined)}>
                  {x.t("common.cancel")}
                </Button>
              </span>
            </span>
          ) : null}
        </>
      }
    >
      <span className="flex flex-wrap items-center gap-2">
        {row ? (
          <span
            className={cn(
              "flex items-center gap-1.5 text-xs",
              row.state === "ready"
                ? "text-success"
                : row.state === "failed"
                  ? "text-destructive"
                  : "text-muted-foreground",
            )}
          >
            {row.state === "ready" ? <Check className="size-3.5" aria-hidden /> : null}
            {row.state === "failed" ? <CircleAlert className="size-3.5" aria-hidden /> : null}
            {x.t(codeKey("value", `ToolState.${row.state}`), {
              defaultValue: row.state,
            })}
          </span>
        ) : null}
        {setting ? (
          <Button size="xs" variant="outline" disabled={fixed} onClick={choose}>
            {x.t("settings.toolChoose")}
          </Button>
        ) : null}
      </span>
    </Row>
  );
}
