// The English message of every `_tag` the contract uses: record types, ref
// forms, union members, calls and events.  `tagged` refuses a tag missing
// here, so none goes undescribed (codec.ts).  One tag, one message, in
// whichever union it appears.

// A task's states, which tag its state's form (records.ts) and are the
// values `where.state` takes (base.ts, TaskState).
export const taskStates = {
  queued: "No step that makes an output has started",
  active: "A step that makes an output has started; not ended",
  done: "Every required output delivered",
  failed: "Ended: a person must act",
  cancelled: "Ended by the user; partial files deleted",
} as const;

export const tagMessages: { readonly [tag: string]: string } = {
  // record types and refs
  task: "A task",
  add: "An add, or the add call",
  queue: "The queue and the core's own record",
  entry: "An entry of a list",
  listed: "An entry a question lists, as the look through its list that found it has it",
  item: "An item at a site",
  result: "A result in the library",
  passage: "A paragraph of a result's transcript",
  profile: "A profile",
  profile_group: "A group of profiles",
  defaults: "The user's defaults",
  setting: "A setting",
  signin: "A site's sign-in",
  site: "A site's own settings, such as the profile its links get",
  device: "A device",
  gate: "Whether a site lets Arroxy in now, how much of its limits is used, and what waits there, the next to go first",
  own_folder:
    "A folder of the person's own in the Library; an edit of one with no id, its patch a path, adds it",
  found_file: "A video or sound file of the person's own",
  beside_file: "A document beside the person's own videos, such as a PDF that goes with a lesson",
  text_model: "A model that makes or translates transcripts on this computer",
  ai_service:
    "Where an AI's answers come from: a program, an app or a company's service the person has",
  ai_chat: "What was asked of an AI about one video, and its answers",
  ai_answer: "One answer of an AI about a video",
  schema: "The contract this core serves",
  thumbnail: "An item's thumbnail",
  lyrics: "A song's lyrics, from its file",
  // An input of words to search a site for, and a site page of what it found.
  search: "A search of a site for some words, or its results",
  channel: "A channel's page",
  playlist: "A playlist's page",
  watch: "A video's page",
  comments_off: "A video whose channel turned its comments off",
  unreadable: "A page the site changed, which the reader can't read",
  gone: "A page the site says is removed, or private",
  empty: "An answer that held nothing",
  route: "The route is down",
  site_page: "A page a site shows at an address, read as it is",
  site_page_row: "A row of a site page: a link with what the site shows of it",
  site_comment: "A comment on a video's page, as the site shows it",
  site_answer: "What a site answered one request of Arroxy's",
  search_suggestions: "What a site's search box suggests for the words typed",
  diagnostics: "What a person sends to get help",
  feedback: "What a report to Arroxy's maintainers carries beside its words",
  vote: "The votes sent to Arroxy's makers, for coming features and missing languages",
  import: "What old Arroxy's settings and profiles would become here",
  rollback: "How to go back to old Arroxy from this install",
  reset_arroxy: "What Reset Arroxy would put back",
  notes:
    "What changed in the running version and in each release since the one last seen, and what an offered update brings",
  absent: "No record has this key",
  // values
  ask: "The person at the computer Arroxy runs on is asked, on its screen",
  link: "A link",
  file: "A file on the core's machine",
  explore: "Explore, the desktop app's browser",
  browser: "A browser on the core's computer",
  ratio: "Stop seeding at this upload ratio",
  seeded: "Stop seeding after this long",
  direct: "Go out directly",
  proxy: "Go out through a proxy",
  system: "Go out the way this computer is set to, through its proxy if it has one",
  script: "A proxy set by a script, which Arroxy can't follow, so it goes out directly",
  once: "Run once",
  repeat: "Repeat: a subscription",
  removed: "Its task was removed",
  auto: "The add's language when served, the original otherwise",
  custom: "Slower than the site rules by this factor",
  single: "The original track",
  selected: "The tracks in these languages",
  all: "Every track",
  ...taskStates,
  // waits
  question: "Waiting for an answer",
  looked_up: "Looked up, not started",
  paused: "Paused",
  held: "Held by its step's hold",
  turn: "Waiting for its turn",
  quiet: "Its look-up's site has stopped answering for now",
  // decisions
  kept: "Kept, with its task",
  turned_away: "Turned away",
  // a question's prompts
  choice: "A choice set to ask",
  entries: "Which entries, or how many",
  missing: "A kind the link has none of, and what to make it as instead",
  // plan
  links: "Links a client picked out of a text",
  sample: "A sample offer for a library type",
  input: "The offer of one input",
  had: "The person has the item: a result in the library or a file in a folder of their own, in place or on a drive that is away",
  in_downloads: "Another task in Downloads makes the item",
  continues: "A task in Downloads holds part of the file and goes on with this link",
  // calls
  edit: "The edit call",
  remove: "The remove call",
  // refusals
  unsupported: "A field or method this core doesn't know",
  invalid: "A value this core doesn't accept",
  stale: "A record changed since it was read",
  disk_full: "The disk with the core's data had no room for it",
  not_built: "Known to this core but not built yet",
  server_unconfirmed:
    "A server an AI agent named that this core never used, without the person's yes",
  // find's answers and watch's events
  records: "Whole records",
  projected: "Records cut to the fields named",
  groups: "Counts by group",
  exports: "Edit items that recreate the records",
  reset: "Start again from this snapshot",
  record: "A record changed",
  left: "A record left the set",
  counts: "The counts changed",
  actions: "A set's actions or their reach changed",
  live: "The snapshot is complete; changes follow",
};
