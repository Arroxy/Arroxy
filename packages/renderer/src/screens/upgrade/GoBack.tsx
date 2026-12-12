// Going back to old Arroxy, in the side pane beside Settings: the steps
// the core gives for this install, in order, each in the catalog's words,
// with what it needs right there: the file to download, a command to copy,
// and this window's own controls for what to undo first (Don't start at
// login, the `arroxy` command's Remove).  Arroxy does none of the steps
// itself.

import { useEffect, useState } from "react";
import { Copy, Download } from "lucide-react";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type GoBackRead, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { CommandRow } from "@/screens/settings/ThisComputer";
import { Retry } from "./Retry";

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly record: GoBackRead };

export function GoBack({ onClose }: { onClose: () => void }) {
  const x = useText();
  const s = useStore();
  const act = useAct();
  const label = useActionText();
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [round, setRound] = useState(0);

  // Read anew each time the pane opens, after an action here and on Try again.
  useEffect(() => {
    let live = true;
    s.goBack().then(
      (record) => live && setLoaded(record ? { _tag: "ready", record } : { _tag: "gone" }),
      () => live && setLoaded({ _tag: "failed" }),
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds, so with `s`
    // here the steps were asked for again on each change.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the steps are read on opening, after an action and on Try again
  }, [round]);

  const frame = {
    title: x.t("goBack.title"),
    context: x.t("goBack.context"),
    closeLabel: x.t("goBack.close"),
    onClose,
  };
  if (loaded._tag !== "ready")
    return (
      <Pane {...frame}>
        <div role="status" className="flex items-center gap-2 p-4 text-sm">
          {loaded._tag === "loading" ? <Spinner aria-hidden /> : null}
          {x.t(
            loaded._tag === "loading"
              ? "goBack.loading"
              : loaded._tag === "gone"
                ? "goBack.none"
                : "goBack.noCore",
          )}
        </div>
        {loaded._tag === "failed" ? (
          <Retry
            label={x.t("goBack.retry")}
            again={round > 0}
            onRetry={() => {
              setLoaded({ _tag: "loading" });
              setRound((n) => n + 1);
            }}
          />
        ) : null}
      </Pane>
    );

  const { record } = loaded;
  const copy = (command: string) =>
    navigator.clipboard?.writeText(command).then(
      () => s.toast({ key: "goBack.copied" }),
      () => s.toast({ key: "goBack.notCopied", values: { command } }),
    );
  return (
    <Pane {...frame}>
      <ol className="flex list-decimal flex-col gap-4 p-4 ps-9 text-sm">
        {record.steps.map((step) => {
          const params = (step.params ?? {}) as { readonly [k: string]: unknown };
          const link = typeof params["link"] === "string" ? params["link"] : undefined;
          const command = typeof params["command"] === "string" ? params["command"] : undefined;
          const turnOff =
            step.code === "turn_off_start_at_login"
              ? record.actions.find((a) => a.code === "turn_off_start_at_login")
              : undefined;
          return (
            <li key={step.code} className="ps-1">
              <div className="flex min-w-0 flex-col gap-2">
                {/* A folder's path wraps anywhere, so a long one stays in the pane. */}
                <span className="[overflow-wrap:anywhere]">{x.code("rollback", step)}</span>
                {link !== undefined && /^https:\/\//i.test(link) ? (
                  <a
                    className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Download className="size-4" aria-hidden />
                    {typeof params["file"] === "string"
                      ? x.t("goBack.download", { file: params["file"] })
                      : x.t("goBack.release")}
                  </a>
                ) : null}
                {command !== undefined ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <code
                      className="min-w-0 rounded-sm bg-muted px-2 py-1 font-mono text-xs [overflow-wrap:anywhere]"
                      dir="ltr"
                    >
                      {command}
                    </code>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={x.t("goBack.copy", { command })}
                      onClick={() => void copy(command)}
                    >
                      <Copy aria-hidden />
                    </Button>
                  </div>
                ) : null}
                {turnOff ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-fit"
                    onClick={() => void act(turnOff).then(() => setRound((n) => n + 1))}
                  >
                    {label(turnOff)}
                  </Button>
                ) : null}
                {step.code === "remove_command" && s.shell ? (
                  <div className="rounded-md border">
                    <CommandRow shell={s.shell} />
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </Pane>
  );
}
