// The trial's kept window journeys (kept-journeys.ts), and nothing else: a
// branch that renames one mends this list, which the landing queue doesn't
// count as its own code (land.ts, `landCode`), as it holds no rule.  Since the
// cut these are every window journey but the pseudo-locale walks (pseudo.ts).

/**
 * Each kept journey, by its file (without `.test.ts`) and how its name
 * begins, enough of it to name one test.
 */
export const KEPT: Readonly<Record<string, ReadonlyArray<string>>> = {
  addChoose: ["a pasted video's Choose first… pane has its file's name"],
  addList: [
    "a pasted link that names a video and its list shows the",
    "a pasted list's pane keeps only the list's own, its profile",
  ],
  addLookUp: ["an option changed while the links are being looked up"],
  addOneLink: [
    "links copied one at a time join one row: the first fills an",
    "Download, pressed as",
  ],
  addPaste: [
    "Paste, reached and pressed by keys alone, looks the copied",
    "a Download pressed while its link is looked up starts it",
    "Clear, pressed after a Download while the pasted link is",
  ],
  addSearch: ["a link typed into the box, or words put there, look"],
  addSeveral: ["the Several links tile's hint says it takes a list or a"],
  canDo: ["every feature on What Arroxy can do plays its loop to the"],
  chooser: [
    "Download keeps every video but the one unticked, once more",
    "a list's Download that would start an unknown number of",
  ],
  coming: ["I want this asks first, and a vote reaches Feedback only"],
  crash: ["a screen that fails while drawing says so in its place"],
  details: [
    "Apply returns to Change with the new value under the old",
    "a download held for a sign-in says in its details what to",
    "in the app, a failed download's Pick a folder opens the",
    "a download's quality grid starts at the formats the quality",
    "a list's row pauses the whole list by its button, moving to",
  ],
  downloadsTable: [
    "in the table a heading sorts and turns the order around,",
    "a press just as another download comes under a resting",
  ],
  explore: [
    "Explore's Home and profile menus show over the page though",
    "Download waits until Explore's sign-ins reach the core",
    "the toolbar's Download on a page of a video you have reads",
    "a site's Sign in opens its page in Explore, saying which",
  ],
  exploreData: ["Clear Explore's data asks first, then removes everything"],
  feedback: [
    "Feedback sends the words written, the diagnostics shown",
    "after Send, the form asks whether the downloads' links go",
  ],
  finished: [
    "Downloads shows what needs the person first, then every",
    "Clear finished…, confirmed, removes every download the",
    "a finished download opens on a double-click and shows in",
  ],
  firstStart: [
    "a new user's first start walks language and look, downloads",
    "Bring over leaves what is new, then the usage reports",
    "first start's usage reports step takes an answer changed",
  ],
  keyboard: ["Download, Cmd+Enter and Cmd+Alt+Enter (paused) in the link"],
  library: ["the Library shows each thing downloaded once, a course"],
  oldData: [
    "someone who had turned Explore off finds the sign-ins",
    "old downloads come over from the question to their places",
  ],
  oneBar: ["in "],
  oneEditor: ["720p and Audio only picked in asked rows wait for Download"],
  part: ["ticking a chapter and then one further away takes every"],
  pastePane: [
    "a paste of several links looked up from the window shows in",
    "Download of a paste with a link unticked starts the rest",
  ],
  pasteRow: ["a pasted video you have already downloaded makes another"],
  picker: ["ticking automatic English and German by people takes"],
  places: ["Settings' Folder is one field that opens Save to: the usual"],
  profiles: ["a deleted profile stays in the list marked Deleted, since"],
  queue: [
    "with every download paused by its add, the queue's line",
    "opening Downloads with over 150 downloads waiting asks for",
    "in a long Downloads list, a change to one download draws that",
  ],
  queueScaleRetry: ["with about 150 downloads, Retry all failed on the Needs you"],
  released: ["on a core that turns off what a release does, Explore shows"],
  settings: [
    "Settings' search finds a setting on any page by a value it",
    "in the app, a newer Arroxy downloads on Update and installs",
    "where the law only asks that the user is told, Downloads",
  ],
  signins: ["in the app, Choose… sets the cookies.txt file to the file"],
  siteProfile: [
    "a profile picked for a link is that download's alone until",
    "a profile picked while a link is being looked up is the one",
  ],
  transcripts: ["Transcripts finds the videos that say a word, and a press"],
  updateBar: ["an update shows in a bar on every screen and not as a line"],
  upgrade: ["after an earlier Arroxy, What's new asks in place of"],
};
