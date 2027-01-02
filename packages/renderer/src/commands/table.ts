// The window's one command table: every keyboard shortcut, its
// label and the place it works. Hints are drawn from it, and the app's
// menu will be, so they can't disagree with what the keys do;
// `commands.test.ts` checks it has no conflicts. Keys a widget handles inside itself, such as
// a grid's arrows or a field's own Enter and Escape, aren't commands. The
// global hotkey, which works with no window, isn't one either: the shell
// registers it from the device record.
import { type Keys, platform } from "./keys";

/**
 * Where a command works. `window`: anywhere in the window, while a mounted
 * component binds it, such as a screen while it shows. Any other:
 * while focus is inside an element marked with it (`area`), and nowhere
 * else. `text` says whether text can be typed there: where it can't, a
 * text field's keys never reach its commands, so they may use the native
 * edit keys.
 */
export const scopes = {
  window: { text: true },
  paste: { text: true },
  list: { text: false },
  pane: { text: true },
  // An open text (screens/transcripts/room), whose keys go line by line, as a
  // player's do, wherever nothing is typed.
  text: { text: false },
} as const;
export type Scope = keyof typeof scopes;

type Command = {
  /**
   * The text naming it in a menu: its `command.*` one, or the action's own
   * words where it runs a row's action, as `action.*`.
   */
  readonly label: string;
  readonly keys: Keys;
  readonly scope: Scope;
};

export const commands = {
  "add.now": { label: "command.addNow", keys: "Mod+Enter", scope: "paste" },
  "add.choose": { label: "command.addChoose", keys: "Mod+Shift+Enter", scope: "paste" },
  "add.paused": { label: "command.addPaused", keys: "Mod+Alt+Enter", scope: "paste" },
  "list.all": { label: "command.selectAll", keys: "Mod+A", scope: "list" },
  // The focused row's finished download: its file opened, as a double-click
  // does, or shown in its folder, as Cmd/Ctrl+double-click does. Enter stays
  // the list's own, opening the details as a click does.
  "row.open": { label: "action.openFile", keys: "Mod+O", scope: "list" },
  "row.reveal": { label: "action.reveal", keys: "Mod+Enter", scope: "list" },
  // What a torrent is called in the list, as files are renamed where F2 does it.
  "row.rename": { label: "torrents.rename.ask", keys: "F2", scope: "list" },
  // The picked downloads' own Remove, on the key a
  // keyboard of the platform has for it: a Mac's Delete is Backspace.
  "row.remove": {
    label: "code.action_on.task.remove",
    keys: platform === "mac" ? "Backspace" : "Delete",
    scope: "list",
  },
  // The search of the screen shown, such as Downloads' or Settings'.
  find: { label: "command.find", keys: "Mod+F", scope: "window" },
  "sidebar.toggle": { label: "command.toggleSidebar", keys: "Mod+B", scope: "window" },
  // Before the pane's own Escape, as the picture that fills the page lies over it.
  "player.small": { label: "command.playerSmall", keys: "Escape", scope: "window" },
  "pane.close": { label: "command.closePane", keys: "Escape", scope: "window" },
  // The search of what the side pane shows, such as a list's Find.
  "pane.find": { label: "command.find", keys: "/", scope: "pane" },
  // What plays from a list, such as a course, wherever it shows; while nothing is typed.
  "play.before": { label: "playing.before", keys: "Mod+ArrowLeft", scope: "window" },
  "play.next": { label: "playing.next", keys: "Mod+ArrowRight", scope: "window" },
  "play.note": { label: "playing.note", keys: "N", scope: "window" },
  // The player, wherever it shows, as in other players; where the focus is on
  // something with a use of its own for the key, that comes first
  // (screens/transcripts/room/keys.ts), and an open text's own keys do too.
  "player.play": { label: "command.textPlay", keys: "Space", scope: "window" },
  "player.playToo": { label: "command.textPlay", keys: "K", scope: "window" },
  "player.back5": { label: "command.playerBack5", keys: "ArrowLeft", scope: "window" },
  "player.on5": { label: "command.playerOn5", keys: "ArrowRight", scope: "window" },
  "player.back10": { label: "command.playerBack10", keys: "J", scope: "window" },
  "player.on10": { label: "command.playerOn10", keys: "L", scope: "window" },
  "player.louder": { label: "command.playerLouder", keys: "ArrowUp", scope: "window" },
  "player.quieter": { label: "command.playerQuieter", keys: "ArrowDown", scope: "window" },
  "player.mute": { label: "command.playerMute", keys: "M", scope: "window" },
  "player.full": { label: "command.playerFull", keys: "F", scope: "window" },
  "player.slower": { label: "command.playerSlower", keys: "[", scope: "window" },
  "player.faster": { label: "command.playerFaster", keys: "]", scope: "window" },
  // Line by line, where its text isn't open beside it, whose own are the arrows.
  "player.before": { label: "command.textBefore", keys: ",", scope: "window" },
  "player.again": { label: "command.textAgain", keys: "R", scope: "window" },
  "player.after": { label: "command.textAfter", keys: ".", scope: "window" },
  "player.words": { label: "command.playerWords", keys: "C", scope: "window" },
  // A question's or chooser's Download, from anywhere in its pane.
  "text.play": { label: "command.textPlay", keys: "Space", scope: "text" },
  "text.before": { label: "command.textBefore", keys: "ArrowLeft", scope: "text" },
  "text.again": { label: "command.textAgain", keys: "R", scope: "text" },
  "text.after": { label: "command.textAfter", keys: "ArrowRight", scope: "text" },
  "pane.download": { label: "command.paneDownload", keys: "Mod+Enter", scope: "pane" },
} as const satisfies Record<string, Command>;
export type CommandId = keyof typeof commands;
