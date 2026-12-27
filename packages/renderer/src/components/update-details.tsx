// What the offered update asks of the person beside its version line: how an
// install with no updater of its own updates (the command its package
// manager runs, else moving Arroxy into Applications, else the link, one of
// them, as the contract's `updateHow` says), the download's progress and
// hold, and where only the app restarts.  The bar on every screen
// (update-bar.tsx) says less and leads here.
import { DownloadProgress } from "@/components/download-progress";
import { useText } from "@/i18n";
import { useStore } from "@/store";

export function UpdateDetails() {
  const s = useStore();
  const x = useText();
  const u = s.queue.update;
  if (!u) return null;
  const portable = s.queue.portable === true;
  const inApp = !s.shell && u.state === "ready" && (u.how.code === "from_app" || portable);
  // The portable's buttons say more than its link, which older clients show.
  const steps = u.how.code === "steps" && !portable ? u.how.params : undefined;
  const command = typeof steps?.["command"] === "string" ? steps["command"] : undefined;
  const move = command === undefined && steps?.["move"] === true;
  const link =
    command === undefined && !move && typeof steps?.["link"] === "string"
      ? steps["link"]
      : undefined;
  return (
    <>
      {move ? <span className="block">{x.t("settings.update.move")}</span> : null}
      {link ? (
        <a
          className="block rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 font-mono underline [overflow-wrap:anywhere]"
          dir="ltr"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
        >
          {link}
        </a>
      ) : null}
      {command ? (
        <>
          <span className="block">
            {x.t(
              steps?.["quit"] === true
                ? "settings.update.commandAfterQuit"
                : "settings.update.command",
            )}
          </span>
          <code className="block font-mono" dir="ltr">
            {command}
          </code>
        </>
      ) : null}
      <DownloadProgress
        progress={u.state === "downloading" ? u.progress : undefined}
        label={x.t("settings.update.downloading", { version: u.version })}
      />
      {u.hold ? <span className="block">{x.code("hold", u.hold)}</span> : null}
      {inApp ? (
        <span className="block">{x.t(portable ? "action.installHere" : "action.restartHere")}</span>
      ) : null}
    </>
  );
}
