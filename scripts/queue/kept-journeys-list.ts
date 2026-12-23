// The trial's kept window journeys (kept-journeys.ts), and nothing else: a
// branch that renames one mends this list, which the landing queue doesn't
// count as its own code (land.ts, `landCode`), as it holds no rule.

/**
 * Each kept journey, by its file (without `.test.ts`) and how its name
 * begins, enough of it to name one test.
 */
export const KEPT: Readonly<Record<string, ReadonlyArray<string>>> = {
  // Paste and add: from a link to its Download, and the races around a look-up.
  addLookUp: [
    "a second link typed after the first by keys alone",
    "a link typed into the box starts nothing",
    "an option changed while the links are being looked up",
  ],
  addPaste: [
    "Paste, reached and pressed by keys alone",
    "a Download pressed while its link is looked up starts it",
    "Clear, pressed after a Download while the pasted link is looked up",
    "a Download pressed while its link's paste is on its way is dropped",
    "a link pasted in another window while a cleared look-up",
  ],
  addList: ["The playlist, on a pasted video in a list, downloads every video"],
  addSeveral: ["the Several links tile's hint says it takes a list"],
  pastePane: [
    "a paste of several links looked up from the window",
    "a new paste over a paste with a link unticked replaces it",
  ],
  // Choosing: from a list, among formats, a part.
  addChoose: ["a pasted list's chooser keeps only Add without starting"],
  chooser: [
    "Download keeps every video but the one unticked",
    "a video unticked stays out while the videos of the ticked rest",
  ],
  keyboard: [
    "Download, Cmd+Enter and Cmd+Alt+Enter (paused)",
    "closing the details beside the queue, by answering or by Escape",
  ],
  picker: ["Video codec opens the Picture section as buttons"],
  part: ["ticking a chapter and then one further away"],
  // Details and questions.
  oneEditor: ["720p and Audio only picked in asked rows wait for Download"],
  details: [
    "Change for this download opens in the pane on its title",
    "a failed download leads its details' footer with its failure's fix",
    "a list's row pauses the whole list by its button",
    "a download held for a sign-in says in its details what to do",
  ],
  // Downloads and Done.
  queue: [
    "the queue shows a download that failed under Needs you",
    "Cmd+F goes to Downloads' Find from anywhere",
    "with its troubles unfolded into over 150 rows, the queue draws",
    "a download the queue pauses says so on its row",
  ],
  done: [
    "Done lists every download that finished or was cancelled",
    "Clear… in Done, confirmed, removes every download its filter shows",
  ],
  // Profiles and sites.
  profiles: [
    "a renamed built-in offers Use Arroxy's name",
    "a deleted profile stays in the list marked Deleted",
  ],
  siteProfile: [
    "Remember for the site keeps the bar's profile",
    "a profile picked while a link is being looked up",
    "Per site's popover, opened while the pasted links are looked up, stays open",
  ],
  // Settings, first start and an upgrade.
  settings: [
    "the speed limit takes a number with its unit",
    "a setting the user changed offers Reset",
    "in the app, a newer Arroxy downloads on Update",
    "Settings, picking a language whose words can't be fetched",
  ],
  updateBar: ["an update shows in a bar on every screen"],
  firstStart: [
    "a new user's first start walks language and look",
    "after an earlier Arroxy, the import comes first",
  ],
  upgrade: ["after an earlier Arroxy, See what's new lists the running version's notes"],
  // Explore and Watch.
  explore: [
    "Download waits until Explore's sign-ins reach the core",
    "Download on a page of a video you have reads Download again",
    "a toast over Explore's page carries its lines and buttons",
  ],
  watch: ["a video opened from a list shows its page at once"],
  // When things break.
  startup: ["in the app, once its core dies, the window says Arroxy stopped"],
  crash: ["a screen that fails while drawing says so in its place"],
  // Layout: one phone's width; then, of the pseudo-locale walks, long words on
  // four full screens and right to left on three.
  pasteRow: ["at 390 px a look-up whose site has stopped answering"],
  pseudoXA1: ["fresh's window in en-XA keeps its text in its boxes on every other"],
  pseudoXA2: ["busy-queue's window in en-XA keeps its text in its boxes on its first"],
  pseudoXA3: ["ended-downloads's window in en-XA keeps its text in its boxes on its first"],
  pseudoXA6: ["item-question's window in en-XA keeps its text in its boxes on its first"],
  pseudoXB2: ["busy-queue's window in ar-XB keeps its text in its boxes on its first"],
  pseudoXB3: ["ended-downloads's window in ar-XB keeps its text in its boxes on its first"],
  pseudoXB6: ["item-question's window in ar-XB keeps its text in its boxes on its first"],
};
