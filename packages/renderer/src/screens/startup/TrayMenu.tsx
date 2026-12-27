// The tray menu's design, which the shell draws with the platform's own
// menu (9D): a status line, Open, Download the copied link with its
// shortcut, the queue's own Pause or Resume and its update's next step, and Quit. While the core isn't
// ready, only Open and Quit work. Shown here for the state gallery, which
// passes `c` to show a state in place of the core's.
import { Fragment, type ReactNode } from "react";
import { Shortcut } from "@/components/shortcut";
import { ofHotkey, usableHotkey } from "@/commands/keys";
import { type Connection, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useQueueLine } from "@/view/queueLine";
import { useActionText } from "@/view/action";

export function TrayMenu({ c }: { c?: Connection }) {
  const s = useStore();
  const connection = c ?? s.connection;
  const x = useText();
  const label = useActionText();
  const ready = connection._tag === "ready";
  const line = useQueueLine();
  const queueActions = [
    ["pause_downloads", "resume_downloads"],
    ["update", "restart_to_update", "restart_to_install"],
  ].flatMap((codes) => s.queue.actions.find((a) => codes.includes(a.code)) ?? []);
  const item = (text: string, opts: { hint?: ReactNode; off?: boolean } = {}) => (
    <div
      role="menuitem"
      aria-disabled={opts.off || undefined}
      className={cn(
        "flex items-center justify-between gap-6 rounded px-2 py-1 text-[13px]",
        opts.off ? "text-muted-foreground" : "hover:bg-primary hover:text-primary-foreground",
      )}
    >
      {text}
      {opts.hint ? <span className="opacity-70">{opts.hint}</span> : null}
    </div>
  );
  const status = ready ? line : x.t(`startup.${connection._tag}.title`);
  return (
    <div
      className="w-64 rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl"
      role="menu"
      aria-label={x.t("tray.label")}
    >
      <p className="px-2 py-1 text-xs text-muted-foreground">{status}</p>
      <div className="my-1 h-px bg-border" />
      {item(x.t("tray.open"))}
      {item(x.t("tray.downloadCopied"), {
        hint:
          s.prefs.hotkeyOn && s.prefs.hotkey && usableHotkey(s.prefs.hotkey) ? (
            <Shortcut keys={ofHotkey(s.prefs.hotkey)} />
          ) : undefined,
        off: !ready,
      })}
      {queueActions.map((a) => (
        <Fragment key={a.code}>{item(label(a), { off: !ready })}</Fragment>
      ))}
      <div className="my-1 h-px bg-border" />
      {item(x.t("tray.quit"))}
    </div>
  );
}
