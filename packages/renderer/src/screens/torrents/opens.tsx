// Whether the system opens magnet links and torrent files in Arroxy: as Settings
// has it, and offered once on the Torrents page.  Only the desktop app can.
import { useEffect, useState } from "react";
import type { Opens, OpensKind } from "@arroxy/client/bridge";
import { column, Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Shell, useStore } from "@/store";

type State = { readonly [K in OpensKind]: Opens };

/** How it stands, read again as the person comes back to the window: a change made in the system tells nobody. */
function useOpens(shell: Shell | undefined) {
  const [state, setState] = useState<State>();
  const [failed, setFailed] = useState(false);
  const [read, setRead] = useState<() => void>(() => () => {});
  useEffect(() => {
    if (shell === undefined) return;
    let shown = true;
    // Only the newest read counts: an older one may answer after it.
    let newest = 0;
    const now = () => {
      const mine = ++newest;
      void shell.opens.state().then(
        (s) => shown && mine === newest && setState(s),
        () => {},
      );
    };
    setRead(() => now);
    now();
    window.addEventListener("focus", now);
    return () => {
      shown = false;
      window.removeEventListener("focus", now);
    };
  }, [shell]);
  // Whether it is how the person asked for it, or theirs to choose in the system's page.
  const ask = async (kind: OpensKind, on: boolean): Promise<boolean> => {
    if (shell === undefined || state === undefined) return false;
    setFailed(false);
    try {
      if (state[kind]._tag === "choose") await shell.opens.choose();
      else {
        const after = await shell.opens.set(kind, on);
        if (!("on" in after) || after.on !== on) throw new Error("It stayed as it was");
      }
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      read();
    }
  };
  return { state, failed, ask };
}

/** Settings' two rows, none outside the app. */
export function OpensRows() {
  const x = useText();
  const { shell } = useStore();
  const { state, failed, ask } = useOpens(shell);
  const [last, setLast] = useState<OpensKind>();
  if (state === undefined) return null;
  return (
    <Group title={x.t("settings.torrent.group.outside")}>
      {(["magnet", "torrent"] as const).map((kind) => {
        const now = state[kind];
        const name = x.t(`settings.torrent.opens.${kind}`);
        const how =
          now._tag === "by_hand"
            ? x.t(`settings.torrent.opens.${now.where}`)
            : now._tag === "unsupported"
              ? x.t(`settings.torrent.opens.not.${now.reason}`)
              : now._tag === "choose" && now.on
                ? x.t("settings.torrent.opens.isSo")
                : now._tag === "switch" && now.on && !now.back
                  ? x.t("settings.torrent.opens.macPicks")
                  : x.t(`settings.torrent.opens.${kind}Hint`);
        return (
          <Row
            key={kind}
            label={name}
            hint={
              failed && last === kind ? (
                <span role="alert" className="text-destructive">
                  {x.t("settings.torrent.opens.failed")}
                </span>
              ) : (
                how
              )
            }
          >
            {now._tag === "switch" ? (
              <Switch
                checked={now.on}
                onCheckedChange={(on) => {
                  setLast(kind);
                  void ask(kind, on);
                }}
                aria-label={name}
              />
            ) : now._tag === "choose" ? (
              <Button
                size="sm"
                variant="outline"
                aria-label={x.t("settings.torrent.opens.chooseFor", { name })}
                onClick={() => {
                  setLast(kind);
                  void ask(kind, true);
                }}
              >
                {x.t("settings.torrent.opens.choose")}
              </Button>
            ) : null}
          </Row>
        );
      })}
    </Group>
  );
}

/** The one offer of it, until the person answers it, where a press is enough and it isn't so already. */
export function OpensOffer({ onAnswered }: { onAnswered: () => void }) {
  const x = useText();
  const { shell, toast } = useStore();
  const { state, ask } = useOpens(shell);
  const now = state?.magnet;
  if (now === undefined || !("on" in now) || now.on) return null;
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2 border-b bg-muted/60 py-1.5 text-sm",
        column,
      )}
    >
      <span className="min-w-0 flex-[1_1_16rem]">{x.t("torrents.opens.offer")}</span>
      <Button
        size="xs"
        onClick={() =>
          void ask("magnet", true).then((done) => {
            if (!done) toast({ key: "torrents.opens.failed" });
            onAnswered();
          })
        }
      >
        {x.t(now._tag === "choose" ? "settings.torrent.opens.choose" : "torrents.opens.yes")}
      </Button>
      <Button size="xs" variant="outline" onClick={onAnswered}>
        {x.t("torrents.opens.no")}
      </Button>
    </div>
  );
}
