// The player's keys, wherever it shows and without a press on it first.  They
// give way to whatever has the focus and uses the key itself: a button's Space,
// a list's arrows, a menu.  An open text's own keys, line by line, come first too.
import { useCommand } from "@/commands/dispatch";
import type { CommandId } from "@/commands/table";
import { useText } from "@/i18n";
import { type Player, SPEEDS } from "./player";
import { useHow } from "./Controls";
import { usePlayed } from "./room";

const PRESSED = "button, a, summary, [role=button], [role=checkbox], [role=switch], [role=radio]";
const ROWS = "[role=row], [role=option], [role=tab], [role=treeitem]";
const MOVES =
  "[role=grid], [role=listbox], [role=tree], [role=tablist], [role=radiogroup], [role=toolbar], [role=slider], [role=separator], [data-slot=toggle-group]";
/** Whether the page under the focus scrolls by ↑ and ↓. */
const scrolls = (el: Element): boolean => {
  for (let at: Element | null = el; at && at !== document.body; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))
      return true;
  return false;
};
/** Whether what has the focus leaves the player a key: a letter, the space bar, or an arrow. */
export const left = (key: "letter" | "space" | "across" | "upDown"): boolean => {
  const el = document.activeElement;
  // A menu takes its keys, a dialog has the window; the player's own panel is no such one.
  if (el?.closest("[role=menu], [role=dialog]:not([data-player]), [role=alertdialog]"))
    return false;
  if (el === null || el === document.body || key === "letter") return true;
  if (key === "space") return !el.closest(`${PRESSED}, ${ROWS}`);
  // The player stands in a pane that scrolls, and on it these are its own.
  return !el.closest(MOVES) && !(key === "upDown" && !el.closest("[data-player]") && scrolls(el));
};

/** Binds one; without `run` it is no key of the player's where it stands. */
const useKey = (
  player: Player,
  id: CommandId,
  uses: Parameters<typeof left>[0],
  run: (() => void) | undefined,
) =>
  useCommand(id, () => run?.(), {
    enabled: () => run !== undefined && player.state().stage !== "cant" && left(uses),
  });

/** `says`: told in words what a key changed, where nothing else shows it. */
export function usePlayerKeys({
  says,
  full,
  words,
}: {
  says?: (what: string) => void;
  full?: () => void;
  words?: (() => void) | undefined;
}) {
  const x = useText();
  const { player, lines, keyless } = usePlayed();
  const how = useHow();
  const jump = (seconds: number) => () => {
    player.jump(seconds * 1000);
    says?.(x.length(player.at()));
  };
  const louder = (by: number) => () => {
    const { volume, muted } = player.state();
    // Louder ends the mute where it was; quieter than nothing it can't get.
    if (muted && by < 0) return says?.(x.t("playing.silent"));
    player.setVolume(Math.round((volume + by) * 20) / 20);
    says?.(x.t("playing.volumeIs", { volume: x.percent(player.video.volume) }));
  };
  const faster = (by: -1 | 1) => () => {
    const at = SPEEDS.findIndex((s) => s === player.state().speed);
    const speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, at + by))]!;
    how.setSpeed(speed);
    says?.(x.t("explore.watch.speedValue", { speed }));
  };
  useKey(player, "player.play", "space", player.toggle);
  useKey(player, "player.playToo", "letter", player.toggle);
  useKey(player, "player.back5", "across", jump(-5));
  useKey(player, "player.on5", "across", jump(5));
  useKey(player, "player.back10", "letter", jump(-10));
  useKey(player, "player.on10", "letter", jump(10));
  useKey(player, "player.louder", "upDown", louder(0.05));
  useKey(player, "player.quieter", "upDown", louder(-0.05));
  useKey(player, "player.mute", "letter", () => {
    const { muted, volume } = player.state();
    player.mute(!(muted || volume === 0));
    says?.(
      x.t(player.video.muted ? "playing.silent" : "playing.volumeIs", {
        volume: x.percent(player.video.volume),
      }),
    );
  });
  useKey(player, "player.slower", "letter", faster(-1));
  useKey(player, "player.faster", "letter", faster(1));
  useKey(player, "player.full", "letter", full);
  const line = (by: -1 | 0 | 1) =>
    keyless && lines.length > 0 ? () => player.step(by) : undefined;
  useKey(player, "player.before", "letter", line(-1));
  useKey(player, "player.again", "letter", line(0));
  useKey(player, "player.after", "letter", line(1));
  useKey(player, "player.words", "letter", words);
}
