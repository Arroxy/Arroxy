# Architecture

The rules that span modules, one section per subject: each rule with its reason (Why) and, where a reader would otherwise try one, the options it ruled out.
A rule about one module is in that module's interface comment instead, and the reason for a big, hard-to-reverse choice is in `docs/adr/`.
Code that depends on a rule here names its section, as `(ARCHITECTURE.md, Lists)`; rename a section only together with the comments that cite it.

A few rules describe features designed but not built yet, such as subscriptions, seeding, live recording and pairing a device; until one is built, the core refuses its calls as `not_built`.

## Modules

- **The core is nine modules behind a thin front, each owning its tables and the knowledge below.**
  A call that does work answers at once with a hold, `had` (Library's `begin`) or `started` with a way to stop it, after which Tasks keeps or deletes the work folder.
  A started call reports progress and notices and ends `done`, `hold`, `gone` or `failed` with a code and actions, or, for a fetch, `replaced` with a fresh offer.
- **Sites** (`packages/core/src/sites.ts`): how sites serve media and their pages, and how to ask without getting banned.
  Its site gates (`packages/core/src/site-gates.ts`) say whether a request may go to a site now: they know a site's limits and refusals, and no link or download.
- **Sign-ins** (`packages/core/src/signins.ts`): where an account's credentials come from.
- **Media** (`packages/core/src/media.ts`): how a file is built and read, with no network request.
- **Planner** (`packages/core/src/planner.ts`): pure, what the user wants met with what is known.
- **Library** (`packages/core/src/library.ts`): what exists, and which lists the user follows.
- **Tasks** (`packages/core/src/tasks.ts`): what the user asked for and what's happening.
- **Dispatcher** (`packages/core/src/dispatcher.ts`): which ready step is offered next.
- **Settings** (`packages/core/src/settings.ts`): what the user keeps between tasks: every user layer, the built-in profiles as data, the core's settings and each device's preferences.
- **Host** (`packages/core/src/host.ts`): what the machine has and can take.
- **The front implements the contract and holds no rules:** it routes each ref to its owner and builds the views that span modules, the queue (Tasks' want and its one progress figure, Host's tools and update, Sites' holds) and an item (Library's states, Tasks' tasks for it).
  Its watches read this start's event log, where every owner's changes go (`hub.ts`).
  Why: a rule has one owner.

## Tasks

- **Steps are worked out, never stored:** the planner derives a task's outputs and steps (probe; for a list, its listing and its entry probes; fetch) from the choices, the outcomes so far and what each engine declares, and Media's `passes` turns the outputs into pass steps, so an edit leaves nothing stored to go stale.
- **Media declares how each output is made, and Tasks runs one `output` step per planned output** (`media-outputs.ts`):
  the planner decides whether an output is made and what it reads, Media's entry holds the code that makes it, what it reads, what it lands and how its files are named, and Tasks decides when it runs.
  Each `output` step is ready when its inputs are, and holds, reports progress, fails and stops on its own; whether its failure ends the task is whether its output is required.
  The subtitle files of every track are one output.
  Why: an output's recipe spread over four modules made each new output a change to all four, and one step for several outputs couldn't hold or stop one of them.
- **Wants are stored on their own records,** the task's, its add's and the queue's, apart from where the task is; a record with no want reads as go.
  Each write to a want or a task's layer is stamped with its session (a check's `retry` as the core's own) at the core's stamp time (`clock.ts`).
  How Tasks writes a stamp is in `tasks.ts` ("Wants are written on tasks").
  Why: only a stamp newer than an end or a hold acts, so no one-time action needs a counter.
- What pauses a task is one rule in Tasks (`verbs.ts`, "One pause rule").
- **A restart is a fresh attempt epoch that makes only what is missing by Library's state.**
  It starts from its own probe, answered from a fresh offer when Sites has one, so a Retry sees what the site offers now.
  But a Retry whose main output's files all came whole delivers them, whatever the site offers now, while its choices still take them (`tasks.ts`, `keepingWhole`); Start over takes what the site has.
  Files belong to the item they were made from: where the link leads to another one by then, the Retry goes on with the first as when the site refuses the probe (below), and fails with `leads_elsewhere` where its files don't answer its choices, keeping them (`filesOfAnother`).
  When the site refuses that probe, or it waits for a sign-in, a task that has its main output's files goes on from the offer its last probe found, each extra still to fetch ending as a notice (`tasks.ts`, `goesOnWithout`); any other fails or waits as its probe did.
  An output whose file isn't found is missing and is made again with a notice; one on an offline folder is present, and a step that reads it meets the folder's hold.
  Start over, the `start_over` intent on any task holding files, stops the task and discards its files before that restart.
  A task that ended, done, failed or cancelled, keeps the data its downloader kept for fetching until a restart drops it; a restart that doesn't probe again ends without it.
  Why: a video made private or removed since never blocks work this computer can finish from files it has, and the library can still learn an item's fields after the fact, such as who posted it, from tasks that ended since their last probe.
- **Whether a choice can still change is one rule in Tasks, from its first reader and the task's state,** which `get`, `plan` and `edit` all report.
  The planner names each choice's first reader, `begin` counted (`planner.ts`, "Which step first reads each choice").
  A choice changes now until its first reader starts, and the planner then works the steps out again; an answer that sets choices is such an edit.
  What a started step read stays on top as long as Tasks keeps it (`tasks.ts`, "Started values").
  What fixes a choice after that, by the task's state, and how a list's task is judged by the tasks under it, are Tasks' (`tasks.ts`, "Whether an edit to `key` changes it").
  The site filters (position, date, length and views) are never read by the downloader's listing, only handed to it: their first reader is the screen, so an edit of one always applies, whether made before a link's first rows or after an answer, and a list listed under other ones is listed again from its top (`lists.ts`, "A list's rows and cursor belong to the site filters").
  An edit on a list's task reports each task under it that can't take a changed choice now, with that task's reason.
  An edit reports each change it didn't make with its code, those of a Retry that finds the file had included, since it makes no file again, and offers what does: Start over or Download again.
  Why: no edit claims a change Arroxy won't make, and every client shows the same reason.
- **The folder is fixed at `begin` and recorded with the work folder, whose files also fix the fetch's choices.**
  A restart keeps both while those files carry, using a file only when the new plan picks its format and never deleting one before what replaces it is whole, except after a short output, whose files may be broken; and a folder edit's report says the change wasn't made for them, with Start over, which starts over in the edited folder.
  A restart delivers new outputs beside the result's present files, and uses an edited folder only when it makes the main output again.
  Once the main output's files all came whole, and while no pass or delivery runs, an edit of the folder takes them along with nothing downloaded: the work folder moves there first, on its drive by a rename, else by a copy that takes its place only once each file is whole on the other drive (`tasks.ts`, "A download whose files all came goes to another folder").
  A part of a file stays where it is until Start over: what a downloader goes on from is only as good as its own notes beside it.
  A full folder's hold offers Pick a folder while an edit can still move the task (`tasks.ts`, "What an edit of the folder takes").
  Why: the work folder, room check and folder hold stay on one drive, a full or read-only folder is just when a person picks another, and a transcript added later sits next to its video, where media servers pair them.
  Ruled out: a pass that reads one drive and writes to another, which still leaves a file with no pass to copy; and a delivery from one drive to another, which is no help to a pass that has no room.
- Turning an extra or embedding off is the one change to a choice that stops a running step (`tasks.ts`, "Ending early always applies").
- **Each output is delivered when the last step that writes it ends:** moved from the work folder into its folder and recorded in the library, with a copy kept while a later step still reads it, as a hard link where the drive allows.
  Once every file is hashed, the delivery is Library's (`library.ts`, "Deliveries Library carries out on its own"), which no task's Cancel or Remove stops, so Cancel ends the task at once with the file counting as delivered, Remove goes at once, and the task's work folder stays until the files land.
  A restart while the earlier epoch's files still land waits for them.
  Each delivered file of an item that came from the web carries the mark browsers add to their downloads (`host.ts`, "Marks files as downloaded from the internet"), and a file from the user's own disk none (`library.ts`, "The link whose files are marked").
  Why: a file the user's apps take away breaks no later step, a seeded torrent costs its size once, and no Cancel, Remove or crash leaves a file in the user's folder that the library never recorded; and the OS warns before running a downloaded program or a document's macros, wherever the user opens it.
- **A premiere, which its offer marks as a video the site serves whole once it ends, is held until then and fetched as a video, never recorded live.**
  Why: a premiere the laptop woke late for still arrives whole.
- **A choice no engine honors for this item becomes a notice, not a failure;** a choice with nothing to act on, such as a video quality for an image post, is silent.
  A container left `auto` or unset that can't hold what is embedded is replaced, such as by MKV for styled subtitles, with a notice; one a layer names stays, and embedding adapts, dropping what it can't hold with a notice.
  A binding kind, one whose source is user-set or a picked built-in's, directly or through a binding library type, and an offer with no part of it but with parts of other kinds never fails and never falls back on its own: the task waits on a question, a `missing` prompt, that names what the item has and offers what can make it.
  When a profile or Your defaults set the kind, it offers the profiles whose kind fits, the built-ins first, the answer changing the task's profile for this task alone; when the add or the task set it, it offers the kinds the item has, the answer changing the task's kind.
  Nothing answers it for the person, so it has no Accept and `Needs you` holds it, and an add's paste-wide Download leaves it open; only a line the person has for a link that holds one thing comes before it ("Which profile a link gets").
  It is asked before any choice a layer asks, so a look-up says it before its Download, and its answer, a profile or a kind with no pick, decides nothing: a look-up stays quiet, asking on under what the answer set.
  A list's which-entries question holds the shown item entries that the profile's or Your defaults' kind leaves none of and asks about them once, in a `missing` prompt that counts them:
  the answer is a profile they read (`pick.missing`, which the core turns into a `profiles` row beneath any row the answer names itself), and left unanswered they are turned away `wrong_kind` as before;
  a kind the add or the task set asks nothing about them.
  An item with no part of any kind keeps failing `wrong_kind`, as does an entry a walk turns away where no question is open, such as a subscription's check or a list whose question asks no entries, or after its `missing` prompt went unanswered; a subscription never waits on a person.
  An item with no part fails `tool_refused` instead where the system wouldn't run a downloader that comes before the one that answered, since that one may have read it.
  The list's `entries_wrong_kind` notice counts the entries its walks turned away `wrong_kind`, those after an unanswered `missing` prompt too, in every walk of the list, since a Retry's walk decides none of them again.
  Its fix, offered when the entries have a kind, takes those entries again as the kind they have, as served when they have several, kept entries or none, in a new add that skips the entries the walks kept.
  An Automatic kind only steers: an item without it is taken as served, with a notice.
  A person's own link that leads straight to a file or a document is never asked for the kind a profile or Your defaults set (see Library types, "A link's own file"); a kind the add or the task sets still asks.
  Why: no profile can order steps wrongly or ask for what only one engine understands, and a container picked for a TV is the one delivered.

## Choices, profiles and settings

- **A profile holds typed choices, never an engine's options,** rules over the offer, steps or FFmpeg arguments.
  Why: Sites picks the downloader at run time, profiles outlive engines' option names, and the core checks an agent's request field by field.
- **Kind is what the main output is and the parts it is made from; extras are the optional outputs:** subtitles, thumbnail, description, NFO, transcript and, for a list, its own files (see Library types) and a playlist.
  Every field is a choice of its own, under a dotted key such as `quality.height`, `embed.cover` or `extras.nfo`, as each entry filter is, so a layer that sets one leaves the rest to the layers below.
  As served, the shipped kind, takes every media part, never subtitle tracks.
  Subtitle languages left Automatic are the add's language, else, when the item has none in it, the one it is spoken in, as sound tracks are; `spoken` is always that one.
  A language a layer names stays the only one, and where a video has none of these, or nothing says what it is spoken in, its subtitles are left out, with a notice naming the first it wanted; where the site lists none at all and they were for inside the video alone, only with a language named for that download, or every video of a profile that embeds English would carry one.
  Every choice is one line of the contract's table (`choices.ts`, `choiceFields`).
  Why: a profile that sets a height cap leaves the user's codec preference alone, and `.info.json`, which only niche tools read, would tie Arroxy to yt-dlp's layout.
  Someone who asks for only the subtitles and names no language wants the ones there are, not a failure on every video that isn't in their computer's language.
- **Which choices can act on a kind is one table, `kindUses.ts`, which the planner's rule of what acts and the schema's `uses` both read:** a choice outside a kind's list never acts on that kind's output, whatever the offer holds; the converse needs the offer (a section, chapters, SponsorBlock's coverage, the switch a choice belongs to), which the planner adds.
  The schema serves `uses` for each kind that makes one kind of output, never for Everything, an unset kind or Ask, which show every choice; a profile's editor narrows to the list of its kind and names what the profile keeps for others, and Your defaults are never narrowed, since every profile inherits them.
  Why: a client that held its own list of what a kind uses would drift from the plan, and a value kept for another kind comes back when a one-time change or an answer makes that the task's kind.
- The quality rule ranks its fields in one fixed order, whatever layer set each, and meets what it can't get with the closest stream, never a failure, explaining each pick (`ranking.ts`, "Quality ranking").
- **Each of six layers leaves a choice unset or sets it,** bottom to top: Arroxy's shipped values (the library type's over General's, and the planner's picks for this top-level task), the user's defaults, their defaults for this library type, the profile, the add, and the task (answers and edits); the values a started step read sit on top as the layer `started`.
  Where an offer names a stretch of its item, as a YouTube clip's link names a stretch of its video (`Offer.section`), the planner picks that stretch as the section, cut exactly, so a clip downloads as a part copy and setting the section to `none` gives the whole item.
  A picked built-in profile's own values sit in the profile layer, under the user's changes to it, and the user gives one way to the layers below by setting it to `inherit`.
  The library type is resolved first, from every layer but the per-type one, which can't set it.
  The highest layer that sets a choice replaces the ones below whole, lists and filters included, so no layer brings an Automatic value back over a user layer: a user who wants Arroxy's pick unsets their default.
  The two exceptions are the subtitle switch, which languages named above it turn on (below, "Naming subtitle languages"), and an action's sound tracks ("An action on a finished download").
  A task's own values (an add of one input's, where that task's edits land) may set a choice whose off is having no value (an entry filter, a section or exact subtitle tracks) to `none`, which turns it off for that task whatever the layers below set, and is cleared like any value.
  A fix that turns one of them off writes it, and one that turns off a choice with an off value of its own writes that value, since unsetting the task's value would only bring back what a list, add or profile below gives.
  The planner reads `none` as the value of the layer that holds it, which gives no value, so no reader of a resolved choice knows of it; no profile or default holds one, so Save as new profile, Make default and the change list leave out the value it hides.
  A `none` over layers that set nothing is stored, and the record shows it, but the choice resolves to no value as before, so the write reports the task unchanged.
  Every client shows a resolved choice's source, user-set, built-in or Automatic (`GLOSSARY.md`, choice); a user-set or built-in choice is binding, an Automatic one only steers.
  An add with one input has no task layer on its top-level task (`tasks.ts`, "An add of one input").
  Why: one merge serves every layer, a picked 720p is 720p whatever the user's defaults say while leaving them every field it doesn't name (`docs/adr/0009-choices-in-layers-kept-in-the-core.md`).
- **Naming subtitle languages, or exact tracks, turns subtitles on, as files beside the media:** going down from the task, the first layer that sets a subtitle switch (`extras.subtitles`, `embed.subtitles`, `extras.subtitleText`) or names languages or tracks decides.
  One that sets a switch leaves the switches as set, and one that only names them turns subtitles on, where a switch already on says, else as files (`planner.ts`, `subtitlesNamedIn`).
  An answer that sets one switch and leaves files as suggested (`accepted`) keeps the files the question showed.
  A save to your defaults leaves a subtitle choice where it was set when a download would get other subtitles without it there, which the planner judges by resolving both ways (`subtitlesHeld`).
  An edit that names languages, none included, also clears what its layer held against them: its switches set to off, unless another is on there and says where they go, and its exact tracks (`subtitlesWrite`), so languages picked always come.
  What all these choices come to is one fact, `subtitles` on the resolved languages, with the layer that decides and what taking the languages back gives: a client that read it from the switches would say Off where a newer core says German.
  The fact's `where` says the same of the switches: files, inside, both, or only in Transcripts, which is what they come to with neither of the others on, with the layer of the first that is set and what unsetting them gives, and it is absent while subtitles are off.
  So a client shows them as one choice that writes all of them at once in the layer it edits (`subtitlesWhere.ts`) and hides it while subtitles are off, since only the languages turn them on and off for a person.
  It has no Make this your default of its own, which would turn subtitles on in defaults that have them off; the review of every change saves it.
  Ruled out: the switches side by side, which read as able to contradict each other; and Transcripts as a value of `subtitles.place`, which let one choice say files and another none.
  They stay apart in the contract: saved profiles hold them, and a finished file's Embed is only the second.
  An empty list of languages is none: nothing is made, whatever a switch says.
  The switch stays Automatic, its reason naming the layer, and a save writes it as a row of its own where the layer it goes to sets a switch that would otherwise hold over the languages.
  Why: a person who picks German wants German subtitles, whichever client they pick it in; a client that wrote the switch beside the languages would leave every other client, and every agent, with languages that do nothing.
- **A task reads the profile's and the user's defaults' versions at its pin, its add's and task layers as they are now, and shipped values when used.**
  The pin is the contract's `Pin`, whose comment says what it is.
  `add` sets it to what `plan` showed, at most current; every restart but rework, to current; an entry, to its list's task's; and Use current versions and a change of which profile a task reads move it forward, as each new version of a layer it reads does while it is a paste's task waiting quietly for its Download, which pins it.
  Nothing else moves it, and nothing lowers it.
  An edit to an add or a task reaches every task that reads that layer as an edit on that task would, as far as each choice can still change there.
  An update may change what an Automatic choice or a built-in's own value gives a queued task, and release notes say when.
  Why: a profile edit never changes a queued task, what a card showed is what its add reads, what a paste shows before its Download is a preview of what the Download starts, even after the defaults change in the paste bar's own dialog, and an edit to a queued 300-video add reaches its 300 tasks.
- **A profile is a stable key over immutable versions, and so are the user's defaults, global and per library type;** what makes a version, and a built-in's own values, are Settings' (`settings.ts`, "A version is made only when").
  `get(task)` says when an unended task's still-editable choices would differ at the current versions, naming the layers and choices, with Use current versions, an edit like any other on a task or a set, which moves tasks only as far as the versions it showed.
  Each profile action on a download (Save as new, Update ‹profile›, Make this your default, Back to ‹profile›) carries its change list, which the planner works out (`planner.ts`, "A download's change list"), Tasks offers (`tasks.ts`, "Save as new and Update ‹profile› on a download") and Settings writes:
  the write takes exactly the reviewed rows that aren't left out, refusing a row whose change differs at write time.
  Update ‹profile› and Make this your default hand what they saved to the layer it went to: Tasks marks each value on the layer it lives on with the version Settings made, so a task reading that layer at a pin at or after it reads that layer's value in place of its own, while a task pinned before keeps the value, which stays stored (`tasks.ts`, "Saved choices").
  Each one's Undo restores the previous choices as a new version, moving no task but a paste's waiting ones, which follow every new version, and restates each saved choice on its layer (`settings.ts`, "Update's and Reset's Undo").
  A choice no release honors any more becomes a notice on each task that reads it.
  Why: a release changes nothing the user set, a value saved into a profile follows it as the profile's own values do, without changing a queued task's file, one pin can't move tasks back without carrying a defaults edit along, and one list deciding the offer, the review and the write makes a no-op Update or an unreviewed write impossible.
- **Every profile has a Duplicate, a `CopyOf` of `{profile: key}`,** the one way to copy a profile when no download differs from it; what the copy carries is Settings' (`settings.ts`, "Duplicate: a new profile").
  Why: what a copy carries is a product rule, so it lives in the core, not in a client that would copy layer values and build a patch.
- **Profile groups are records the core keeps** (`profile_group`), each with a name and a place in the groups' one order, and a profile names its group or reads the one it starts in: the built-ins by what they make (Video, For TVs, Other), the user's own in Yours, Arroxy's starting groups shipped as data, as built-ins are (`settings.ts`, "Profile groups").
  A group is where a profile sorts, not what it makes: it bumps only the profile's revision, Reset leaves it and Duplicate copies it.
  Removing a user's group sends its profiles back to where they start, with an Undo; a starting group always exists.
  Profile and group records offer Move up and Move down as the core resolves them, so no client works out a profile's neighbours within its group.
  Which groups a client shows closed, and which sections of a layer's choices, is that client's own view state, never stored in the core.
  Why: every client shows the same groups and the same order, while closing a group or a section decides nothing another client must agree with, and storing it on the device would bump the device's revision and stale a pending Undo of a profile removal.
- **Removing a profile hides it from pickers, never from `find`,** which shows it as removed with the action that restores it; its key stays taken, and what follows its key keeps following it.
  A device whose active profile it was moves to another in the same write, so a device always has one, and each line that gave it, a site's or a kind of link's, is switched off and keeps it by name, its links going by the next line until the Undo (`settings.ts`, "Removing a profile").
  An add naming a removed profile is accepted, its report naming it.
  Why: removing never fails nor changes what a subscription downloads.
- **Settings, profiles and subscriptions live in the core, typed in the contract** (`docs/adr/0009-choices-in-layers-kept-in-the-core.md`); a file is only a way in or out, through the contract.
  Profiles and subscriptions keep a key, chosen or generated and never changed.
  What changes how the core downloads, the user's defaults included, is global; a device's own preferences, such as its active profile, quick profiles or theme, are per device.
  The clients proving themselves with the daemon's own token are one device, and each paired device is another.
- **A client keeps only what it needs while it has no session,** such as window bounds and a copy of its language and theme, which the core's values replace whenever a session opens.
  Why: the screens shown while the daemon starts or has failed already use the user's language and theme.
- **Configuration as code is an `edit` batch with `managedBy`,** in the patch shape `find` returns, less its read-only fields.
  It creates the records it names, a subscription included, changes only the choices it names, `null` unsetting one, and never writes wants.
  `managedBy` is an owner the core stores on each record the batch creates or adopts and every client shows.
  A value equal to the stored one changes nothing and makes no profile version.
  A key naming a record with another owner, or one the user made, is refused per ref, naming its owner, unless its patch says `adopt`; `release` hands a record back to the user, the way out of `managedBy`.
  A batch that names a profile of its own the user removed restores it, reporting so.
  Removal stays explicit: applying a batch reports each record the batch owns but no longer names as a notice whose actions remove or release it, or, for a built-in, whose user changes are what a batch owns, reset and release it; a dry run lists them.
  Each core serves its own choices as JSON Schema, with each value's description and the shipped values per library type, as part of the contract it serves (see Contract and handshake); there is no YAML or JSON with comments.
  Why: agents write JSON against a JSON Schema fluently, an older client's document can't unset a choice it doesn't know, and an agent validates against the core it writes to, whatever its release.
- **The preview is the contract's `plan`, which runs the planner's `resolve`** over a sample offer the core ships per library type, or a link's offer, asking no site.
  For a profile, a draft of choices or a changed task it returns what the core would make now:
  each choice's value, layer, source, reason and first reader, what unsetting it would give, and for a task whether and how it can still change, leaving out a choice nothing acts on for this item and answering a refused one on its own;
  the names rendered, each field present, missing or waiting on the offer;
  the folder's state and room on the core's machine, read without creating it;
  and what it still needs.
  Why: no client's preview can disagree with what the core would do.
- **A folder choice names a place or a path.**
  A place is one of the computer's usual folders by name (`base.ts`, `PlaceName`), alone or with folders under it (`base.ts`, `folderNameOk`), which the planner turns into that folder on the core's computer; the schema record serves each place with its path there (`places`).
  The core stores a place as its own name and `/` (`videos/Talks`); a person types it in any case and with either separator, as Windows writes it, and a client that takes a folder from one says it through `folderTyped` (`base.ts`) before it sends, so no client keeps a parser of its own.
  A Custom… folder is a path, absolute or under `~/`, stored as written; the planner reads a root with no drive (`/tmp/x`) on a Windows core as on its home's drive.
  Library types ship places, and a Custom… folder the user picks stays the path they picked.
  Old Arroxy's folder inside a place imports as that place (`old-arroxy.ts`, "A folder in one of the computer's places").
  In the Flatpak the core offers only the places its sandbox can write (`host.ts`, "The usual folders a client may offer").
  Any other folder is taken there only where the sandbox shares it with the computer, told by the mount it is on (`host.ts`, `inSandbox`): one it doesn't share can be written too, in memory, and goes with its files when Arroxy closes.
  Why: a profile or default means the same folder on every computer, and the places a client offers are the core's, not its device's.
- **No download goes where the computer starts things from:** a folder it reads by itself at sign-in, on a timer or as a shell opens, such as `~/Library/LaunchAgents`, or one a common program runs every file of as it opens, such as a video player's scripts, is one no download can use (`start-places.ts`), whichever client chose it and whether by its path, through a link or in the Flatpak's dialog:
  the plan says why and asks for another folder, and a download ends with `folder_starts_things`.
  Arroxy's own folders are barred the same way, as `folder_arroxys_own`: the user's data folder, the tools in any other, and the app's, unless a folder downloads usually go to lies in it, as where the app was unpacked right into Downloads. Of the folder a tar.gz was unpacked into, only the folder itself and its `resources`, which holds the code, are: the user may have made another in it.
  Arroxy's own work that makes no file, such as Get the transcript, goes on in the data folder and is not barred (`stateFor`): Arroxy picked that folder, and nothing of it stays there. Get subtitles' files beside or inside the video go where the video is, which is barred as for a download.
  A file added to a video an earlier version saved in one ends as not made for the same reason (`library.ts`, `besideResult`).
  A name or a list whose folders would lead into one loses them, and its files go to the folder chosen.
  No list holds every such program's folder, so this one names those people who download most often have.
  Why: a site names the files Arroxy saves, so one saved there would run as the person, and Arroxy's next update would take one in the app's folder with it.
- **Among tools, a file that may be a program gets `.download` after its name:** in a folder Arroxy looks for tools in, or one with a tool of the user's own (`host.ts`, `holdsTools`), only an ending known to be harmless is kept (`@arroxy/engine/files`, `isHarmless`), and the download says so (`program_renamed`).
  The ending of every file Library puts anywhere comes from one function (`library.ts`, `extOf`), and the plan shows the same name.
  Why not bar the folder, as one the computer starts things from: some have their Downloads folder on the PATH, and videos there harm nobody.
  The core's own PATH counts, as it was when the core started, on a server too.
  The folder is judged as the file is saved: one that comes to hold tools later leaves the names in it as they are, since they are the user's by then.
  A sandboxed core (Flatpak, Snap) knows only the folders of the tools set in it, as it can't read the computer's PATH.
- **A folder picked in the Flatpak's dialog is read by its own path and reached by the portal's** (`documents.ts`): the desktop gives the Flatpak such a folder at a path of its own making, so the queue record says each one's own path (`picked`), and every client shows that one, copies it and says it to an agent (`names.ts`, `ownPath`, `ownPathsIn`).
  What opens a file, goes back to the core or prints as `--json` keeps the path the core gave.
  The own path is where the folder was when it was picked, never proof that Arroxy can write there: typed, it leads only into the innermost picked folder the portal names at that path, and is offline while that one doesn't open, whatever stands at the path by then or lies around it (`ownFolders`, `at`).
  Why: the portal's path names a folder nobody knows, and opens nothing outside the Flatpak; a file written at any other place would land in another folder, or in the sandbox's memory.
- **Reset Arroxy puts back what a person ticks of four parts, and touches nothing its question doesn't name** (`reset.ts`):
  the settings and defaults, with the built-in profiles and the asking device's look; the user's own profiles; the sign-ins, with where they come from and when they are used, and the AI services the person set up, with their keys; and the downloads list.
  Kept, whatever is ticked: downloaded files and the library, every folder choice, the proxy, Start at login, the usage reports choice, that what Arroxy is for was read, links still being looked up to choose from, the queue's pause, other devices' looks and followed channels; a device or site that used a profile of the user's own moves off it, as with any profile removed.
  Settings says for each of its settings which part it belongs to, or that it is kept (`settings.ts`, `resetWith`), so a new one must choose.
  The `reset_arroxy` record counts what each part would take, and the one edit of it carries the person's yes: the parts, and the `revision` of the record they were shown, whose contents the core remembers.
  A part with anything in it that record didn't have as it is now, a download somebody wrote to since, a setting set again or another sign-in at the same site among them, resets nothing at all (`reset_unconfirmed`), and the client asks again.
  So it is while the parts go, which with thousands of downloads takes up to half a minute: of the downloads, each somebody wrote to meanwhile stays and goes on, and any other part that got something new stays whole.
  A person's every write to a download, or to its add, counts in its row (`touched`), so what the yes covers needs no list of the writes that matter, and still holds after a crash.
  Why not a yes to the counts: one download gone since would make room for another, or for a whole playlist, that nobody was told of.
  One thing goes unasked: what a list has added since that the record had, by itself: nobody has written to that list, or paused or resumed the queue, since (`tasks.ts`, `toldOf`); the reset stops its reading.
  Why: a big list grows for minutes, so the question would come back each time.
  No client may skip the question, an agent's words are no yes where its host shows forms, and the call counts as a delete whatever its parts.
  The parts go in one order, whatever order they come in: the downloads, so nothing running is planned again or changes account half way; the sign-ins, their sources first, so a site turned Off is never signed in from one on the way, and a sign-in Off kept from use goes too, since with Off gone it would be back in use; the user's profiles; the settings.
  What an answered import had still to bring over of a part stays behind with it.
  Each is an ordinary write of its owner's, so what follows such a write follows here.
  One that fails is named, and the rest go on; a download that can't go stays until the person resets again.
  The reset under way is kept in the database with what it was a yes to (`reset.ts`, `ResetJob`), so one that a crash or a Quit cuts short never leaves a part half gone: the next start finishes it, and a notice says which parts went and which stayed.
  Why: a person whose Arroxy misbehaves, or who hands a computer on, had to undo each setting, profile, sign-in and download one by one, or delete its data folder by hand, the library's memory of their files with it.
  Ruled out: one button that takes everything, which costs a person their sign-ins to be rid of one setting; a client that sends today's calls itself, whose list of what stays would differ in each client and which leaves it half done when it quits; and an Undo, since cookies and unfinished files can't come back.

## Questions

- **Only a choice set to `ask` asks;** `"*": "ask"` asks every choice that acts on the item, set or not, but a few the planner leaves out (`planner.ts`, "What `"*": "ask"` leaves unasked").
  A prompt the answer leaves as preselected is written `accepted` (`choices.ts`, `Accepted`).
  Why: one screen can change anything for one download.
  Each choice prompt says whether a layer set its choice to `ask` itself (`own`), so a client can tell the few a profile asks from all that `"*"` adds, as in a paste's look-up, which always asks with it.
  On a list, `ask` for a choice about each item, such as quality, is asked once, in the list's question, and one about one input, such as a section or some files, only for the list's own parts (see Lists).
  Why: 30 picked videos don't open 30 format screens.
- **A question that asks a switch, such as the kind, a section, SponsorBlock's mode or subtitle files, asks the settings that act under some answer to it, and each prompt says which answers it acts under (`actsWhile`), which the core works out;** a choice acting under no answer to the switches asked isn't asked.
  A client hides a prompt no term meets under the answer's draft, and still sends its pick, which acts on nothing; it drops a hidden pick of subtitle languages or tracks, which would turn subtitles on.
  The question gives the same terms for each choice it doesn't ask whose acting an answer can change (`unasked`), so what a client shows of one, such as a formats picker's section, follows the draft, never a plan of an earlier answer, failed or on its way.
  Why: one screen asks all a switch turns on, and no client restates the core's rules of what acts.
- **Item or list applies only to a link that names both, such as a video in a playlist.**
  Automatic, it means the list for a subscription and otherwise the item, with a notice whose action is `{itemOrList: list, retry}` on its task once that task has ended.
  An item with both parts and entries, such as a post with an embedded video, takes both (see Lists).
  Why: a pasted video link gets the video, and its playlist is one action away.
- **Automatic, how many is all for a subscription, for a list whose question a person answers by naming entries or all but some, or that lies below such a list, and under a user-set position range with an end; 1 for a search the task names itself, unless its question's answer names entries; and otherwise the load limit, a setting:**
  an add keeps that many entries of each list, a list no one has seen at most 1,000 under all or the load limit (Contract and handshake, the add's bound),
  the first, or the newest for a list its downloader reports newest first (`lists.ts`, "Each list of an add keeps at most its budget"), with the notice "Kept N", never "the first N", since a filter or an answer may leave one of the first out; its params carry the site's total when it reports one.
  So a look-up's list whose answer keeps the preselection, edited or not, as its Download does, keeps the load limit (`lists.ts`, `preselecting`), and that Download's size is bounded, asking no yes even before the list is listed (`lists.ts`, `capped`); an interactive add's preselection, which a person chose to see, still takes the list whole, and a search's its top result.
  The lists below such an answer keep the load limit too, even after Download the rest of its list, since the answer records that it bounds them (`lists.ts`, `boundsBelow`).
  Its action, Download the rest, `rest` with `retry` on the list's task naming that list, walks it whole past the entries the add decided, leaving other lists' counts as they are; past 1,000 entries it needs the person's yes (Contract and handshake).
  `order`, list order or reversed, sets only the turns kept entries take, never which are kept or their numbers (`lists.ts`, "Under `order: reversed`").
  Why: naming entries, or a position range with an end, says what the user wants, and a Download pressed without choosing keeps what a plain add of the link would and starts at once; getting the rest is one restart of the same add, which never takes an entry twice; and a channel downloads oldest first and still keeps its newest 100.
  A search means its top result, shown beside the rest before anything downloads, while a search inside another list is that list's content.
  With the `search` area off (Contract and handshake, "A release serves the areas it turns on"), a pasted search link is one more list: it keeps the load limit, in a folder of its own, while one made of typed words before stays a search (`shipped.ts`, `landingKind`).
- A list's walk asks which entries or how many at the first list with a choice to make, and its answer settles the lists around it (`lists.ts`, "A list asks while").
- **A question holds back only the step that uses its answer, and any client can answer it.**
  That step waits outside the Dispatcher and is then readied in its normal lane.
  A step that opens or fills in a question, such as an interactive add's probe or a list's entry probes, runs in the question lane, which the queue's pause doesn't hold, when its add's schedule is once, and in its normal lane for a subscription.
  The Dispatcher offers the question lane's steps that open a question before every turn, and those that fill one in, as a list's entry look-ups, take turns with the turn keys as one more key per add, which no waiting step of its add holds back, so where a site's spacing allows one start, a new add's step goes next and the fill-ins take their turn as one more add would (`dispatcher.ts`).
  A step whose question its add's Download has answered already runs in its normal lane, since no one waits to see it, but not where a layer sets a choice to `ask`, which that Download leaves to the person (`tasks.ts`, `answeredAhead`).
  A question about item or list, which opens only where a layer sets it to `ask`, opens before the probe, from what `recognize` names, and holds the probe, since its answer decides what the probe gets; that answer leaves Interactive standing, so an interactive add asks on once probed.
  An edit of item or list on a task that nothing decided, unended and not started, that changes where its look-up goes, stops that look-up however far it got, a listing still running included, and looks its link up again as the edit now says, from any client.
  Why: the user at the screen gets the question at once, while a subscription's never runs past Pause downloads, and a list left waiting for its answer never holds back a link added meanwhile, nor waits out another add's burst to fill in its page.
- **An answer is stored whole or not at all:** its choices, the profile and the want sent beside it, its question's end and what it decides of a list's page are one transaction, and steps stop and start only once it is stored (`tasks.ts`, `writeItem`).
  Why: written one after the other, a disk that filled in between left a question answered without the entries a person ticked, and the list then downloaded them all.
  Of a list it decides every entry in that transaction, but makes the downloads of the first part only and says how many it took (`taken_in_parts`); the rest are made a part at a time after it, its lock let go between, under a pause too.
  Why: writes run one at a time, so an answer that made 5,000 downloads kept every other change waiting for 13 seconds.
- **A question's Discard, before any answer beyond item or list and before any output started, removes its task, and its add once no task of it is left;** after either, and on a subscription's list task, it is the answer that leaves every prompt as preselected, drops the asked extras and, on a list, keeps none of the page.
  A closed window is never Discard.
  Why: another client can finish a question a window left, and the core, not each client, decides what Discard removes, so a subscription survives a dismissed check.
- **A list's question shows the load limit's entries, and more only as a person asks:**
  List more lists to a position, a page past what is shown or a List more still listing already asks for, unless a client names another, List all to the end, and Stop listing no further;
  while List all lists the question offers no List more, and one sent then, read before it, leaves it listing to the end;
  each is the `list` intent, which decides nothing and changes no revision, so an answer read before it still lands (the entries prompt counts those the core took, so a client tells when one was:
  `looked`, `contract/src/questions.ts`), and the question stays answerable while it lists.
  Entry probes fill in what a person picks by (`lists.ts`, "While a page asks which entries"), and a page that fails stops the listing or fails the task as the walk says (`lists.ts`, "A which-entries page grows").
  The entries it shows are records of their own, its walk's listed rows (`listed`, by walk and entry, never the library's entry, which every add shares), which its prompt names with their count, how many the library has and the list that asks (`contract/src/questions.ts`, "Which entries or how many");
  each says whether the preselection keeps it:
  in listing order, the entries its filters leave in, as many as the list's how many leaves room for, a user-set count holding, and the prompt says whether the preselection also takes the entries not listed yet, and how many of them at most, so a client counts what it keeps (`preselectsRest`, `preselectsRestUpTo`).
  While a which-entries question is open its page decides nothing (`lists.ts`, "The asking list holds one page").
  `find` pages them in listing order, and `watch` sends again only those whose row changed, and has each leave once the answer decides it, starting over rather than resuming from a cursor; a row holds the library's verdict on its item (`lists.ts`, "A shown item row holds"), and the prompt's count of what the library has counts those verdicts.
  What an answer keeps, turns away and refuses, and which profile and choices its entries read, are the walk's (`lists.ts`, "The answer decides the page";
  "An entry the answer gives a profile");
  since an entry given a profile still takes the choices the answer changed, a client offers every prompt while it picks `profile`, and says the entries read that profile except for the choices changed and those the download itself sets, which hold over any profile.
  Before it is sent, `plan` over a draft answer reports what it keeps under each profile it gives (`screened`: the contract's `Screened`, whose comment says what each field means), since a profile may keep what the download's leaves out and the how many's places go in listing order, so a client shows those counts, reasons and ticks and counts nothing itself.
  Add without starting is the same answer with the pause beside it, which its entries' tasks copy.
  Past 1,000 entries the answer needs the person's yes (Contract and handshake).
  The answer is an `edit` the core composes, with a slot for each value a client sets, the one profile for all of them, kept entries' own profiles and Download again included, so no client knows the patch's layout (`docs/adr/0008-few-calls-verbs-are-edits.md`).
  Why: a 5,000-entry List all never resends every entry with each page; the load limit bounds what an unanswered question costs the site, filling in never risks an account, and seeing more is a look, never a decision, so there is one way to do it.

## Adds and subscriptions

- **An add is one stored request;** one that names no profile gives each link what its line gives, the last of them the active profile of the session's device, which every device has ("Which profile a link gets"), and every add records its resolved language: the device's user-set language, else the locale its app reports, else the core's OS locale.
  `add` may also write now on each task it creates, so Download now is one call; the add's own want stays go or paused.
  Each input becomes a task at once, except one the add leaves out, which its report skips (`AddReport`), as `plan` shows beforehand: one Arroxy doesn't download, a link of a known site that no downloader takes included (`not_taken`), and one that leads to the same download as an earlier input of the same add (`repeat`); an add left with no input to take is refused.
  Which inputs lead to the same download, before the probes and after, is Tasks' (`tasks.ts`, "Two inputs that turn out").
  The add records each input whose download another task makes (`repeats`).
  Why: one download is made once however many of a paste's links lead to it.
  There is no probe outside a task (`docs/adr/0004-every-add-is-a-task.md`); `add` answers each task's state, its wait included, as far as the core knows it without asking a site, such as a question its choices make certain, except that a look-up's task reads looked up only once its question opens, since that wait says the link was looked up.
  Why: an agent that added a link under a profile that asks learns there is a question before it reports the add done, and the sound track `auto` picks never changes with the client that reads it.
  `add` answers every task it made, unless the call asks for a page (`page.limit`, as `find` words it): then the first ones, and `made` counts them all with the ref that lists them through `find`, and the inputs it left out for one reason come as one skip naming them (`inputs`).
  Why: the CLI, the tray and Paste follow each task of the answer, so only a client that can't take them all asks, as the MCP adapter does (its answer can't be asked again, since the add took effect), and `plan` answers no records a ref could list, so it has no page.
  A trial add, an interactive add the caller removes, leaves no add, task or entry decision, but what its probe learned stays, such as a list's fixed numbers and catalog fields.
  Why: a probe's holds, failures and fixes are task states, and a later add numbers a list's entries as the trial showed them.
- **A search is an input of words, which the site rules turn into the site's own search link, so its task is that link's, the very task the same link pasted makes** (`sites.ts`, `SearchRule`).
  The add keeps the words and the search they went to, the device's (`searchOn`, or `namesOn` for a name) where the input names none, so what it searched never changes; the task holds the link alone.
  Its walk, question, how many, order, pacing and waits are a list's: a search adds no step, no wait and no call to a downloader.
  An input with a `match` names one video or song, such as a line of a pasted list of names: its question preselects, and its walk keeps, the first of the top five results that fits the name, else the top one with the notice `check_match`, whatever how many its choices say (`match.ts`; `lists.ts`, `matched`).
  Which one that is is worked out whenever it is read, never stored, so it follows what the filters leave out; a person who picks another saves an answer, as at any list.
  Why: the site's first result is often a live take or a cover, no score can be explained to a person, and a doubt said once in a notice reaches every client.
  Text sent as a link that can only be words is left out as `not_a_link`, with a Search action that looks them up, so the add bar's tile, the CLI's refusal and an agent's next step are one answer of the core's.
  An address without its scheme, a file's path and a link of another scheme are never words (`isWords`).
  Nothing is asked of a site before that action is sent.
  Why: a typed search and its pasted link are one list in the library, every rule a list follows reaches a search with no copy, and text pasted by mistake, such as a password, goes nowhere.
  Where a downloader reads a site's searches only by an address of its own, as yt-dlp reads SoundCloud's, its adapter asks for that address in the link's place, and what it reports names the site's link.
  A result the site gives only a preview of, as its listing tells, is turned away `preview_only` and never takes the top result's place, since its download could only fail; with a working sign-in for the site it is a result like any other, since the account may get the whole of it.
  Ruled out: a search call on the engine interface, which every downloader would have to answer for a few sites; and a search answered before any add, a probe outside a task (`docs/adr/0004-every-add-is-a-task.md`).
- **Which profile a link gets: the add's own pick, else the first line that fits it of one list the person sees and changes: its site's, its kind of link's (music, podcasts), the device's profile, with Your defaults and Arroxy's values under whichever won.**
  The order is one function (`link-profiles.ts`), read from the link alone, never from its look-up, so a card shows the right profile at once and it never changes under the person's hand.
  A site's line is a record of the site's own, apart from its sign-in, kept by Settings (`settings.ts`, "A site's record"), and a link's site is the one `recognize` gives the pasted link, so an embed counts as its page's site; a host may have a line apart from its site's (`SiteRule.profileHosts`), as YouTube Music has from YouTube's, whose sign-in, pacing and item ids stay the site's.
  The kinds' lines are settings, each a profile and whether it is on; a line that is off keeps its profile and passes its links on, and a device may put every line but its own to sleep (`oneProfile`).
  Two more lines step in once the look-up is done: where the profile a link got takes nothing of an item that holds one kind of thing alone, only pictures or only sound, that kind's line gives it another, and with it off, or the item holding more, the task asks (`tasks.ts`, `lined`).
  These two are read as the look-up ends, and a link looked up again, as on Retry, keeps the one it got while its own profile would still take nothing.
  They never step in for a profile, or a kind, picked for the download, for subtitles alone, or for a list's entries.
  A profile an add names is picked, whoever sends it and whatever the line gives, so a plan's own Download names one only where its draft did.
  A person who used Arroxy before it had the lines, updated or coming from old Arroxy, keeps every link's profile: a line they never set reads as off, and their device's record offers them all, until No thanks (`settings.ts`, `offerLines`).
  A task's summary names the site its media came from where the media's own link is at another site than the link pasted, whose host is none of that site's hosts nor under one, as a site's own short link is (`TaskSummary.embeddedFrom`, decided by the site rules), so every client can say the media follows the page.
  It is resolved per link when the add is made and kept on the add, so a later change to a line moves no queued task, subscription or list entry: an add of one input keeps it as its own profile, and of several each link's line's as its task's own, which a profile the add names later takes back (`tasks.ts`, "Which profile a link gets").
  `plan`, the add's record and each task's say which line it came by, or that it was picked, a pick equal to what a site's or a kind's line gives being shown as the line's; `line` beside it says what the link gets with no pick, which `inheritProfile` on a paste gives it back.
  `remember` on an add, or on its edit, makes each of its links' sites keep the profile that link gets, in the same write.
  A paste's links still looked up quietly follow their lines, as they follow new versions, until their Download, but for a profile the add named or one a person gave a task of its own.
  Follow on a link of an add of several that named no profile takes it back to what a link with no pick of its own gets, its line's profile, at once and named so, and it follows from then on as such a link does (`tasks.ts`, `followedRow`).
  Why: a link gets the same profile from every client, the hotkey, tray and extension included, with no work of their own; what a paste shows is what its Download starts; and a person who wonders why a song came as sound finds the line that says so.
  Ruled out: a seventh layer of choices per site or kind, which would explain a choice by two profiles at once; the site's profile on its sign-in, which signing out would forget; lines the person orders, since a link has one site and at most one kind, so no two of a sort compete; and a line by a channel, a word or a length, which is a filter language.
- **A look-up is an add marked so in its facts, which a client makes to show what a link holds before any choice, and which the core reads as interactive (`"*": "ask"`, and a list for a link naming both an item and a list) under the choices its client set, none of which ends its asking but an answer's `"*"`;
  the add stores only what its client set, so no client restates the look-up's own:**
  its list is listed at once, its first page in the question lane, while its task stays queued, waiting `looked_up` rather than on its question, outside Needs you and notifying no device, even failed or held, until its question's first answer beyond item or list (Download, from any client) starts it or Remove, which it offers from the start, clears it from the paste,
  taking the add along with its last task as any trial add's removal does.
  Its record says so (`quietLookUp`, whose comment says when and what a client does with it).
  The add offers Clear while any of its tasks is looked up quietly, one call the core composes (`tasks.ts`, "The add's Clear"), so a paste empties in one press and no client keeps its own list of which tasks Clear may touch.
  An answer with no pick that writes `itemOrList` alone decides nothing: it closes its round without answering the walk's question, asks no size and starts nothing, whatever the task, and any pick beside it is answered as for any list question.
  A switch of its profile writes the add's (or the task's own, where it has a layer), which makes the composed answer stale.
  Of the app's ways in, only a paste a person sees starts one, and `arroxy plan --look-up` or an agent starts a caller's (below):
  the clipboard watch, which reads what was copied as the window gains focus and offers it when it is nothing but links, only fills the link box or its row of copied links ("The link box holds one link" below); the hotkey and the browser extension add a list link as a plain add.
  Why: the paste row shows a list's name, count and what the user has before they choose, a list nobody chose yet never calls every device back, and no client copies the quiet rule to place a row.
- **The link box holds one link; several always live in the side pane, however they came:**
  pasted, typed, dropped, opened from a file or copied elsewhere, they meet the same ticks, with those of sites Arroxy doesn't know and those you have unticked.
  A second link that joins one the person typed takes it along, so none is lost: typed, both move to Several links with the caret; pasted, both are looked up as one paste, or go to Several links when a site is unknown.
  Links pasted while a look-up runs join it the same way, and when that look-up makes no paste, all of them go to Several links together.
  A link the core has answered for, by its paste or by saying why it refused it, gives way to the next one pasted.
  Links the clipboard watch offers are the person's only once they say so: one fills an empty box, and any more, or one copied while the box holds words, wait in one row under the box, joined by later copies, until Open takes them as a paste of them would.
  Nothing is looked up and no pane opens or gives way before that.
  Words in the box are looked up only once the person presses Search or Enter, pasted ones too, and the clipboard watch never offers them: people paste passwords and private text by mistake, and a search tells a site what they are.
  Why: several links in the box had other controls than the same links pasted, and its Download tried sites that Several links leaves unticked.
  Ruled out: the pane opening by itself as the window gains focus, which in a narrow window covers Downloads each time a person comes back with links copied, and needs the row anyway while another pane is open.
- **A look-up has one holder: the paste, the player, or a caller that shows no paste,** its facts' `holder` (absent for the paste, `watch` for one link, `caller`).
  The player asks for `watch`; the core decides the rest by the session's client: the paste's for the window and the phone, a person's paste, and the caller's for every other client, such as the CLI and an agent, so no client's call can take the person's paste (`tasks.ts`, `keepsPaste`, an allow-list since client kinds are open).
  A device keeps one paste, and each of its sessions one watch look-up and one caller's look-up, so a new paste never clears another holder's and a new watch or caller's look-up clears only its own session's old one of that holder.
  The browser extension's are the exception: each of its windows asks about a link of its own over the browser's one session, so none clears another, and the window discards its own.
  Only the paste has the ticks, the set-aside, Undo and the paste bar's figures.
  The core stamps a watch or caller's look-up with the session that made it and removes it, quiet task and add, when that session ends, so no client has to;
  a task its Download covered stays, as any covered task does.
  A start removes the watch and caller's look-ups a stop or a crash left, since no session of the new run holds them.
  A watch or caller's look-up has no Clear or Undo.
- **This download takes this link: one operation gives an unfinished download of a person's own link to a file a new link to it** (`tasks.ts`, `takeLink`).
  Every way in ends there: the edit's `newLink`, which the hold's `new_link` action carries; and an add or a paste's Download whose link leads to the same file, whose own task goes and whose add names the download that went on (`repeats`).
  The new link is looked up first, in place of the fetch, and the downloader that kept the bytes says whether it leads to the same file; the download then goes on from them, or stays exactly as it was, its hold saying why (`refused`; Failures, "A link that stopped working").
  Where no look-up found the file yet, since its site refused the link, nothing is kept to go on from: the new link takes the old one's place, and gives way to another until one leads to the file, whether it waits, is paused or failed (`unfound`).
  An added link goes there only where exactly one download waits for a new link, for a file of the same name and size (`continuedBy`), and only once the link was asked and goes on from the bytes that one kept (`continueInto`); every other answer leaves both as they are, the added one a download of its own.
  So an add takes a look-up, whose record says `continues`; the very link that stopped working is known without one, as `plan`'s verdict `continues`, and is asked as a new one is.
  Any other download of such a file, running, paused or failed, is never touched by an add, nor by another's Retry, and Download again makes a copy of its own.
  Why: a download link often expires, so the person comes back with another address for the same file, by whichever way is nearest, and gigabytes already here must not be fetched again for it.
  Ruled out: refusing another file in the write's own answer, which would hold the write while a site answers; taking a file of the same name alone as the same one, when a new version often keeps its name.
- **A paste is one look-up add of its links,** which leaves out with its reason each one any add would, and which `plan` over the pasted links offers as its Look up once a downloader takes one of them, or over an add's draft holding them, starting then with the profile and choices a client set beside them, which its questions preselect,
  taking the list where a link names both unless the draft sets item or list, so the row names the list, its kind and count before anything is asked, and the item, by its title as Library knows it or as the list's listing gives it, which the task's summary carries as `named`;
  while the add's one task is such a link taken as its list, the add also offers its item alone, the switch alone or the list kept, and once switched the way back, each one call the core composes (`tasks.ts`, "The add's Download and Add without starting").
  While its one link doesn't say whether it is an item or a list (`plan`'s `unsaid`), the add also offers one item, its Download with a how many of one, the list's first if it turns out to be one, so the person who knows what they pasted says so in one call.
  The task keeps what Library knows of its list (`rememberedList`): while it can be switched back, its summary is the list's, with the video it names, so its row reads as the list did, and these two count the list as it was last listed, else, never listed here, as unknown,
  which, under a how many of all, asks the person's yes first, enforced by the core when the Download is taken, never by the client alone (`taskSize`).
  A pane opened on the video is still named for it, by its offer.
  Which way a task can be switched is one rule in Tasks (`tasks.ts`, "Which way a look-up's one link").
  Its Download is the add's `accept`, whose how many, First N or All, is the add's how many written in the same write,
  and its Add without starting the same with the add's pause (`writes.ts`, "The add's Download"), each on the add's record while the add has a task still looked up (a top-level task that no answer beyond item or list decided) that no Download covered; an add that isn't a look-up has none, its questions each waiting in Needs you.
  An open question gets its own Accept at once, as that row's Download sends; one pending or not asked yet, such as a list still listing its first page or a video not probed yet, gets it when it opens (`tasks.ts`, "A task's mark once its add's Download").
  A question with a choice a layer sets to Ask every time, that choice's own `ask` rather than Interactive covering it, gets none, which entries and how many included, though a how many the Download sends its own of is answered by it:
  it waits for the person, its prompts preselected as before, since that ask asks to choose at each download, and the Download's size and the paste's figures count nothing of it (`questions.ts`, `leftToPerson`).
  Covered, a task is no longer a quiet look-up: its failures need a person, one that failed before the Download included, and so does an Accept refused when its question opens, which stays the person's to answer and is never run again.
  A task answered by hand is never touched, and nothing beyond what each Accept writes, the ticks and the saved answers below is stored, so a Retry that finds a new tab still asks.
  `plan` marks each link no known site claims (`unclaimed`), the generic site's for its host, but one whose ending says it is a file, so every client that takes a text or a file of links starts with those left out, as most such pages hold nothing to download:
  Several links leaves them unticked, and `arroxy add --from` sends them only with `--all-sites`;
  a light `plan` (`light`, of links or an add draft) answers only that much for each link and the Look up, fast for a file of thousands;
  links a person names one by one are sent as they are.
  Each link still looked up has a tick (`ticked`): the Download leaves an unticked one out and removes it, as Clear does, and a tick counts in its task's revision alone, so it stales no client's Download.
  In a paste of several, a link to an item you have or have in Downloads starts unticked, as a playlist's entry does, and ticked, it downloads again: the core judges it once, when its item is first known, and marks its task a copy then (`tasks.ts`, `untickHad`), so no Download makes duplicates of it or a copy nobody asked for.
  Its question can save its answer without answering (`savedAnswer`, on the task and on its question):
  kept on the open round, it is what that question's answer and Accept are composed from, so the Download sends it, judged then as any answer is, with its size counted from it;
  it goes with its round, a new attempt epoch included, and nothing is decided before the Download, so entry decisions stay final (`questions.ts`, "A saved answer is a deferred answer").
  An entry of a pasted list that another ticked link of the paste leads to alone isn't preselected, its listed record naming that link (`pastedAs`), and takes no place of the list's how many, so its item is made once whatever the profiles; one the walk lists past the page is turned away as `pasted_as`, unless an all-but answer took the list.
  It is worked out when read, never stored, so unticking that link preselects the entry again; an answer that keeps the entry, by naming it, by naming it to download again, or by an all-but that doesn't name it, wherever the walk lists it, keeps it all the same, the duplicates choice deciding (`lists.ts`, `overlapsOf`).
  The add's record carries every figure its pane, bar row and toasts show (`paste`: links, ticked, still looking up, waiting for a sign-in, not added and which inputs those are, what Download starts and each list's share, the biggest, and the word for what they are),
  and its Download's report says what it started and how many unticked links it removed (`paste_downloading`), so no client sums its rows.
  A client finds and watches the pastes still waiting for their Download through the add filter `offersDownload`, true while it has a link still looked up that no Download covered, ticked or not, its Download offered while one of those is ticked, with `device` for those its own device made.
  A device's open paste is those adds, and a Look up it makes replaces it: once the new add is made, each task of the device's other look-up adds still looked up quietly goes, as their Clear removes it, each add going with its last task, while what a Download covered or started stays; so the bar holds one paste, and a link pasted again is looked up afresh.
  A paste the person changed (a link unticked, one they have ticked, an answer saved) isn't removed by a new paste or by its own Clear but set aside:
  out of the device's paste and offering nothing, its look-ups going on, until its Undo brings it back as it was and clears the paste waiting then, or until 15 seconds pass and its links still looked up go as Clear removes them, after a restart too (`tasks.ts`, "A paste set aside").
  Its Undo is on the paste that replaced it, or in its Clear's report, with that time, so every client offers it exactly as long; one paste is set aside at a time.
  Why: one Download covers the paste however far each link got, the paste's Download and a row's never disagree, no client needs to know which questions are open, a reload, a second window or a Download from anywhere shows the same paste, and a video's link and its playlist's own link pasted apart never both wait for a Download that would walk the playlist twice.
  Ruled out:
  making a replaced paste again on Undo, which looks every link up again, lists each list again and changes its rows' ids;
  a paste joining the one still waiting, its links that lead to the same download under the same choices becoming that paste's rows, which let two waiting rows lead to one list once either was decided;
  it returns only with a design for pasting several links that settles that.

## Lists

- **A list's task screens its entries, adds a task per item entry it keeps and walks each list entry it keeps.**
  When the list's item also has parts of the task's kind, the list's task adds a task for the item alone, which fetches them and is had like any item's, its choices about one input asked in the list's question and set on that task; when the item has parts but a binding kind leaves none of them, the list's task gets the `wrong_kind` notice instead.
  Why: the item's own parts go through `begin`, duplicates and numbering like every other item.
- **What how many, folders, playlists and the tab filter make of a list kind is one shipped record per kind** (`shipped.ts`, `listKinds`): its Automatic how many, whether a level keeps a folder for it, whether its entries land as if each was added alone, whether the Automatic tab filter judges the lists it holds, and whether any tab filter judges it.
  Why: those rules of a kind change in one place.
- **Library keeps every list a task found, apart from the task:** its entries in order with their numbers, its nested lists, the library type it was first delivered under and, for each library type and folder choice it was placed under, the folder of its own level, where the list's and its entries' deliveries go.
  That folder's names are rendered from the list's own fields alone when it is first placed, and a list's item record names each such folder (`library.ts`, "A list's folder").
  Why: a list outlives its task, a channel the site or the user renames keeps one folder, the same list gets the same folder whichever entry is delivered first, and a subscription keeps its type through updates.
- **An entry's numbers are fixed the first time Arroxy records it,** never read again from its position: the site's own, the date with a same-day count, and, on a list its downloader doesn't report newest first, its place among the list's item entries.
  A newest-first list's entries take their date numbers as their places, whatever the library type.
  The list's question and `get` on an entry show them.
  Why: lessons 5 to 8 tried before subscribing stay 5 to 8, and a newest-first list has no stable place to count from until a full walk reaches its oldest end.
- Entry decisions live in Tasks, one per add and entry, final for that add (`lists.ts`, "An add decides an entry once").
- **An entry's task reads its list's task's layers, each whole, with every `ask` read as unset and the choices about that one input removed, under a task layer of its own, so it never asks:** the list's question asked every choice about each item.
  A resolved choice it reports names its layer: `add` for its add's, and `list`, naming the list's task, for that task's own layer.
  Until it restarts, it reads the profile's and the user's defaults' versions its list's task read when it added the entry; a restart reads the current ones, as a top-level task's does, keeping the library type its list's task picked.
  What profile it reads is followed, never copied: its own, else the nearest list task above it that has one, else its add's.
  So a list's edit of its profile, or its Follow, reaches the entries under it, at the versions each is pinned to until it restarts, and its watchers hear; only a profile an answer gave an entry stays its own.
  Follow on an entry with a profile of its own returns it to its list's profile, else its add's, the button naming it (Follow Music).
  Removing the list's task keeps that pick, its task layer and the profile they read through it for them, each entry taking that profile as its own.
  Why: entries that expand an hour later follow the add, not a profile edited since, a Retry after fixing a profile picks the fix up for every task alike, and a retried entry keeps the list question's answers.
- **Each entry filter is an ordinary choice:** the parts to keep (`filter.media`) judge an item's parts, one on an item field item entries, one on a list field nested lists, such as a channel tab's kind.
  A language is a filter for lists alone: it narrows an entry's tracks, and an entry it would leave without its sound or its picture is left out whole, since only the parts to keep and the kind ask for one of them alone.
  It never judges an item added by itself, nor what counts as one (`lists.ts`, `takenAlone`): a pasted post's videos, and the entry of a search that takes one, by its how many or as the person answered.
  There `soundTracks`, the preference every download follows, picks the sound, and nothing fails.
  A playlist such a search takes is judged as any playlist.
  What an entry was taken as is kept with its decision, so Download the rest, a Retry or the list's removal never turns the one result away.
  Why: people set the filter to say which language they prefer, and a link they pasted themselves then failed.
  A size judges what the item's download comes to, until it begins: a new look-up that says more never fails one that has files.
  Under a list, an entry a language or a size leaves out is turned away like any other, and never fails; an item added by itself that a size or the parts to keep leave out fails `filtered_out`, whose fix takes the filter off.
  No listing says either, so under one each entry the budget takes is looked up; a question's page looks no entry up for them.
  What an entry's listing doesn't say of any filter's field is looked up, unless its site applied that filter, and what neither says keeps the entry: its row in the list's question names the filters that couldn't judge it once looked up, as do its decision and one notice on the list, `kept_unsaid`.
  An action on a file already here reads no such filter but its own.
  Sites gets every filter, its downloader applies at the site those it can, and Sites reports which it applied; the planner screens with the rest.
  What a restart carries of each list's listing, and when a change to the filters the site applies lists a list again, are the walk's (`lists.ts`, "A restart is a new walk" and "A list's rows and cursor belong to the site filters").
  An entry its listing can't judge, by a filter or the binding kind, is in line at once all the same: it has its download, whose own look-up says whether it fits (`lists.ts`, "A row to look up is in line at once"; under a question, or in a Reversed list still being listed, the look-up is an entry probe of the walk).
  One that doesn't fit leaves the line, its task removed and its place given to the next entry; the list says how many it left out and why, on its record while its files are looked up and after (`TaskRecord.leftOut`), and a `wait` on such a file settles with the reason.
  Why: a list of thousands shows whole as soon as it is read, though its site takes hours to look up, so each of its files can be paused, moved or cancelled before its turn, and nothing that was never going to download stays as a row.
  Why: one vocabulary reaches every level whichever engine runs, a filter at the site saves walking a busy account, what a listing doesn't show is still screened, and ten asked for are ten that fit.
  Why an entry nothing is said of stays, and is told: some sites never say an item's views, date or size, so leaving it out would empty whole lists, and keeping it without a word reads as a filter that doesn't work.
  Ruled out: refusing an edit of a site filter while a link's first listing runs, since the core can't tell an item from a list until its header comes and every link gets a walk, so it refused every link; reopen if a downloader's first page becomes costly;
  an entry's own download judging a language or a size without its list, which left a failed row for every entry kept out and counted it toward how many;
  a download that ends as left out, a state every client would have to show, for entries no one asked for;
  and an entry given its download only once it is looked up, a few at a time, which kept most of a long list out of sight and out of reach.
- **An answer may name entries its question doesn't show:** the core applies what it says of each when the walk lists it, kept, left out or downloaded again, a kept one still turned away by its filters, and the edited preselection's places worked out then as for the page (`lists.ts`, `RowData.unshown`).
  After a filter change or a profile switch lists the list again from its top, the walk lists on for the entries an answer keeps as far as the listings before it reached, whatever the budget; a name past that waits, kept if the walk ever lists it.
  Download again naming one that Library recorded as a list when a listing gave it its id is refused, as for a list the page shows, since a list has no download of its own to repeat.
  Why: a client keeps the person's picks across a relisting, a saved answer reopened included, instead of dropping the ones the new page doesn't show, and a name the new filter leaves out for good refuses nothing.
  Ruled out: refusing such an answer, which lost those picks or, once the filter left a named entry out, refused Download for a row the person couldn't see to untick;
  the core carrying an answer's names across a relisting so the question still shows them, which shows rows the new filters don't list;
  listing on to the list's end for a name, which could walk a whole channel for one entry the site no longer lists;
  applying names only where the walk lists anyway, which loses the picks of an answer that closes the list.
- A list task its filters left with nothing gets one `nothing_kept` notice (`lists.ts`, "The walk is complete: it ends").

## Waits

- **The Dispatcher offers a step to Tasks, which passes it to the module that runs it; that module starts it or answers a hold,** and ends a started step with one when it meets a condition.
  A hold is a code with parameters;
  when it lifts (a time, and event keys only its owner understands, such as a resource's slot or a site's sign-in);
  whether only a person can lift it, with the actions that lift it when only a person can, and, on a hold waiting on another task (another task's result, or the walk of an entry's list), that task's own actions that move it, which Tasks gives each hold and failure by its code;
  whether _now_ and Try now pass it (the task's own Try now acts on it;
  the hold never lists it again);
  which of these ways past it every client offers first (`firstFix`), Try now for a wait Arroxy ends by itself unless it offers a proxy found or the way back from one, the fix for one a person ends or a spent allowance, and none for a cooldown or a block, which a try too soon makes longer (`tasks.ts`, `firstFixOf`);
  and progress.
  Host holds for a slot, a tool being set up or its download getting no answer, a route down, a site's host gone quiet on its route, or a folder offline or without room, a hold its `folderState`, `ensureTool` or route calls return whole and Library, Sites and Media pass up unchanged.
  Library holds for another task whose result would make this one had, for the task's own earlier attempt epoch's delivery, which it finishes by itself, and for the day a delivery's name waits on (`library.ts`, "The day a delivery's name waits on").
  Sites holds for a sign-in, an item not available yet, a cooldown or a block, pacing, a backoff, or another step's probe of the same item, whose end answers it; Media for a backoff.
  Tasks answers one hold itself, before passing a step on: an add's start time (below).
  Sites and Media lease their own slots from Host.
  Why: a check made before a call can disagree with the call, so no module asks another whether a step would be held, orders reasons across owners or leases a slot for another.
- **An offer never waits on a step's look at its work folder: that look, Library's `begin` included, runs away from the offer, before its site or tool is asked for a slot** (`tasks.ts`, "Looks"; `dispatcher.ts`, `wait`).
  The offer begins the look and answers `wait`; the look answers for the step as the offer would have, a hold or its end, or with the folder it found, which the step's next offer takes and then goes to Sites or Media as any offer does.
  Held for a minute or less, as by its site's spacing, the step keeps that folder for the offer at its turn, a main step with its empty work folder, its claim and the values it started with; a longer hold may outlast the drive's state, so it settles them, as a pause does, and the step looks again (`tasks.ts`, `offerIn`).
  An extra, such as a thumbnail, and a second look-up of a file's link keep it for as long as they wait for a slot, and meet a drive that left meanwhile as they end (`tasks.ts`, `acrossSlot`).
  While a step waits, those held as it is wait for its answer and its add's steps ordered after it wait behind it, the look-ups of its list's later entries included, while those before it, as its list's listing, go on; and an offer whose task a look holds waits too.
  Why: the Dispatcher offers one step at a time, so a drive slow to answer held every ready step, other drives' downloads and a list's new entries included; a folder looked at before the slot shows a folder full, offline or too long at once, even with every slot taken; and a download spaced out never spends its turn on a look while a step that needs none, such as a list's look-up, takes it.
- **A list's entry is looked up at its own place among its add's steps, the one its download takes** (`lists.ts`, `turnOrderIn`; `tasks.ts`, `turnOrderOf`), behind its list's listing and the downloads of the entries before it, save under Start now, whose steps go as they come.
  The files of a post that holds several go at their post's place, in the post's own order whatever the list's.
  So a file named by its day's number on a newest-first list waits for its day alone: a day is counted once look-ups have passed it (`library.ts`, `fixPassedDays`), not when the whole list is looked up.
  Why: a list's look-ups and downloads share its site's pause where the site serves its own files, so with every look-up first, 60 videos had four files after ten minutes.
  Ruled out: Sites keeping a request free for downloads, which would have it know a list's steps apart; and one look-up at a time, which halves how fast every site's links are looked up.
- **A task with no step running waits on one reason at a time, the first that holds it** (`tasks.ts`, "A task with no step running waits on the first of").
  A waiting step holds no slot, shows a time or progress when known, and goes on by itself.
  Every wait and failure says who moves it next: Arroxy, by time or an event it watches, or a person, which `find` filters and groups by; a hold waiting on another task takes that task's, so a task behind a paused one waits on a person.
  What a task's state, queued or active, says is Tasks' (`tasks.ts`, "A task's state: queued").
  Why: one rule explains every task that isn't moving, and "what's stuck?" reads only what waits on a person.
- **A task whose only running steps are look-ups its site has stopped answering waits on that site (`quiet`), since its last report;** a look-up is quiet once its tool has said nothing, no row, progress or word, for 20 s past the spacing it keeps and any wait it announced (`sites.ts`, "A probe's ceilings"), and stops being so at its next report.
  It goes on by itself: the site answers, or the silence ceiling stops the look-up, which backs off as a hold.
  A download has no such ceiling, since a tool may work on a large file in silence for minutes: its tool's own time limits end a request nobody answers, but the FFmpeg yt-dlp hands a stream to has none, so its adapter ends a run that fetches streams or subtitles once nothing came for ten minutes, and longer where it keeps long pauses (`ytdlp.ts`, `unlessSilent`).
  Why: a person watching a list's look-up whose next pages never come is told it waits on the site, while a slow site that still answers, or one the person's pacing spaces out, says nothing new; Sites alone hears its tool, so only it can tell the two apart.
- **A task needs a person when it failed, asks a question, or waits on a hold of its own that only a person lifts; a pause never makes it need one, nor does a hold on another task, nor anything a look-up's task meets before its answer, nor a question its add's Download answers as it opens, unless that Accept is refused (see Adds and subscriptions).**
  Its record says so (`needsPerson`), `find` filters by it, and the queue's record counts these tasks (`needsPerson`).
  The core's own notices that only a person can get past carry `needsPerson` too (`Notice`), and the queue's record adds them to those tasks in one total, `needsYou`, which its own line says ("3 need you") and every client shows as Needs you, never a sum of its own.
  The CLI and MCP mark such a notice as needing the user.
  Why:
  one rule decides what calls the user back, so the window, the tray, the CLI and an agent never disagree, and the core can later stop counting one thing twice (a task failed for a tool beside that tool's notice), in the module that owns it, with every client following;
  a pause the user set never calls them back for it;
  and a task held on another leaves the count to that task, where the user acts.
  The task count stays apart, since a count leads to the records it counts and its ref lists tasks only.
- **The core puts each task in one section of Downloads: Needs you when it needs a person, else among the finished (`done`) once ended, Paused while a pause holds it, Downloading once started (active, `tasks.ts`, "A task's state: queued"), else In line;
  a look-up's task waiting quietly is in none, nor is a list's task done or cancelled once its walk kept an entry as a task, since those tasks stand for it.**
  Its record says which (`section`), `find` filters by it, and the queue's record counts each section's tasks (`sections`, whose comment says how); so `sections` counts the tasks Downloads shows, a list's in its one row included, and may total fewer than the counts by state.
  A pause holds a task as it shows it (`tasks.ts`, `pauseShown`): a list's task the person asked to list through its pause shows none while its walk may list, so its record, its actions, `find`'s `pausedBy` and the counts of Resume add and Resume all read that one rule.
  The window's sections, the tray's "downloading" and the CLI show these and decide no section themselves.
  A list's entry decisions, final for its add, decide it, so removing the entries' tasks never brings it back.
  Why: the window and the tray never disagree, as a started task asking a question would read as downloading in one and Needs you in the other; and a finished list's own task would count one more finished than the window shows, which lists its entries in its place.
- **A download waiting for a newer downloader (`page_unread`) is no work in progress:** it stays in line, but keeps no list going (`going`), is in no queue figure, is nothing a stop loses (`ifStopped`), and settles a `wait` as one that ended does (`tasks.ts`, `restingHolds`).
  A `wait` settles on `turned_away` too, most often a wait of half an hour or more, and on a site that stays closed for another half hour or more (`slowHolds`, `closedLong`), and the CLI ends with a code of its own for each.
  Why: the newer version may take weeks, and a list, a batch, Quit's question or an agent's call that waited for it would read as busy with nothing running.
- **A list's task its entries' tasks stand for stays done, and its record counts the downloads under it that haven't ended, at any depth, the lists under it left out, and how many downloads its own entries have in all (`going`), so every client says the list goes on while one does, never Finished, and the list's row says how many of those are done.**
  Its record's end is when the last task under it ended, at any depth, where that is later than its walk's end, which stays the task's stored end; `find`'s `ended` filter and order, its groups' latest and a watch's start read the record's end (`tasks.ts`, `shownEndsOf`).
  Why: one link's downloads, still running after its walk, read as one list that hasn't finished, and then finished when its last download did, on every surface alike.
  Ruled out: the list's task staying unended until its entries end, a tree of tasks whose state comes from the tasks under it, with pauses, retries and the finished part's history to follow;
  and writing the last end into the list's task's stored end, which a list that ended before it would need a migration for.
- **A list is one row in Downloads, in the one section the core gives it (`downloads.section` on its record): Paused when all that is to come of it is, else Downloading once any of it has started, its look-up included, else In line.**
  Its record says how far it is with it (`downloads`): the downloads done, at any depth, of those the list keeps, the ones still to look up counted in, with no total while they can't be counted.
  It keeps saying so once its own task asks, fails or is tried again; a list whose task was removed has no record left to say it, so its downloads share a row in each section instead.
  A failed download stays in the total, so a list that ends short says so ("58 of 60"); one cancelled, removed with nothing made, or left out by a filter or as had is in neither.
  The section rule above still holds for each task: the row stands for the list's tasks in the other sections too, and changes no task's own section.
  So the queue's `sections`, `find`'s `section` filter, the tray and the CLI count and list downloads, as each count's ref lists them, while a heading in Downloads counts the rows under it, a list as one, each where a record's section puts it; no client adds the two up or compares them.
  A list's download that needs a person never folds into its row: it stands for itself in Needs you, naming the list, and the row says how many of the list do, so Needs you, its filter and its count hold every one of them, and only them.
  Where nothing of the list moves, its row says what holds it instead of Downloading (`client`, `listStatusOf`); a moment's pause between a site's look-ups is no such hold, since the list goes on, but as many downloads as may run at once there and a full hour are.
  A list that only waits for its downloads' look-ups, as once a pasted one's Download is pressed, shows among its steps the step of its downloads that goes on first (`tasks.ts`, `stepAwaited`), none while one of them runs but a look-up, so its record's wait gives that one's reason and time to every client and ends a `wait` as it does, while the trouble stays counted on the downloads alone.
  It looks at them a few times a second at most, since a site that closes changes what holds each of thousands.
  While its walk goes, a Pause, Cancel or Start now of the list's task reaches every unended download under it, though Start now none paused by itself, and its Resume or Back in line those it paused or started (`tasks.ts`, `wantOver`); after it, its downloads' own set does.
  Removing the list's task leaves its downloads going.
  Why: sixty videos of one link, spread over three sections and moving between them every few seconds, never said how far the list was or gave one place to pause it.
  Ruled out: `sections` counting a list as one, which would have the tray say one download while three run, and a count's ref list other than what it counted; and one row for a list's downloads in each section, which shows one list up to three times.
- **Each finished or cancelled task has one row in Downloads, below what is still to come: its own, or, while a list it came from still has its task, the outermost such list's** (`find`'s and `watch`'s `finishedRow`; `tasks.ts`, `finishedRows`).
  A list has its row once its own task ended and didn't fail, and nothing under it is in line, downloading or paused; until then what finished of it has none, since the list's row above says how far it is.
  One under it that needs a person holds the row back no more than it folds into the list's row above: it stands for itself in Needs you.
  A list whose own task failed stands in Needs you, not here, and once nothing under it is to come, what finished of it has rows of its own, as after its task is removed: with neither row, files it made would show nowhere.
  A row's place is by its record's end, so a list's moves up when a retried download ends again, and back when its last one is removed; a watch sends its record again then, so a client that pages while it watches still has it once.
  The other filters match a list by one finished or cancelled download under it that matches them all, so a site's filter finds a list whose own link is elsewhere; `ids` name the rows.
  The rows are only read: the actions that come with them reach the downloads that match, never the lists, and a write or a `wait` that names them is refused.
  Counted by a key, such as a site, a row counts once for each value a download it stands for has, so the number beside a filter is the rows it leaves.
  The Remove on the record of a list with nothing to come, one inside another list too, and that of a set that names it by its id, takes the finished and cancelled downloads under it, as its row's does, and leaves one that was tried again meanwhile; a set's other actions reach the list itself; the list's task stays, in no section and with no row, as its downloads stand for it still.
  A set's Remove leaves the task of a list that has a download still to come, unless it takes that download too; a list that failed stands for itself, so it goes. A Remove that names the list's task by its id drops it alone, and says how many of its downloads are still there.
  What the list still said, such as an offer to download the rest, then shows on no row: clearing it is the person's word that they are done with it, and pasting the list again offers the rest.
  Why: a playlist of three hundred, once finished, is one thing the person did, in one place, and no part of it shows as finished while the rest runs; and a page of rows has to come from the core, since a client folding pages of downloads would show a list again on each page it reaches into.
  Ruled out: `section: done` folded by each client, for that reason; one order over what is to come and what has ended, whose places move while a page is read; a stored mark of a row, stale after each retry and removal; and removing the list's task with its last download, which takes its notices, its choices and what an add of it says with it.
- **An ended list's record offers Pause, Resume and Cancel over what hasn't ended under it, a list inside it still looked up included, each counted** (`tasks.ts`, `actionsUnder`).
  They lead a done list's own actions and follow a failed one's fixes, and Cancel over more than one asks first, as a set's does.
  Each call names what is under the list when it is sent, so unlike a set's it also reaches a download that began since the read: the person named the list, not its members.
  Beside them comes the list's own speed limit, which names the list itself: each download under it without a nearer limit follows it, one that begins later too.
  Once the list's task is removed its downloads are ordinary downloads, named by `origin` as the list's set, whose read offers these too.
  Why: stopping a list's downloads is one act on every surface, from the record the person opened, and the CLI's `task cancel <list>` sends what the window's Cancel does.
  Ruled out: a client composing them from the set's read, which each surface would do on its own; a reach in the record's call, which the core keeps only a while though a client may hold the record long, or the ids themselves, which make a long list's record long;
  the set's other actions, whose counts change with things no event of the list tells, and whose facts cost a read of every download on each change.
- **The core counts each section's held and failed tasks by trouble, the same hold or failure about the same site, tool, folder, route or resource** (`tasks.ts`, `Trouble`), on the queue's record (`troubles`), each with when the soonest of them lifts and the ref that lists them, as `find` filters and groups by it.
  A task paused, asking or waiting for its turn has none.
  A count of downloads that wait for one sign-in also says why, where all of them wait for the same reason (`why`), so a row of links their site refused says that, not that they wait for a sign-in.
  Each task's record carries its own trouble (`trouble`), worked out on each read as the counts are, so a client folds a count's tasks by that key the moment a task's record changes; clients show these counts and keys and decide no grouping themselves.
  Why: 300 downloads one site's cooldown holds read as one line with one time, and a fix offered on that line reaches every task it names, on every surface alike.
  Folding by the set a count's ref lists instead was ruled out: that read answers after the task's own record does, so a download that joined or left a trouble showed on the wrong side of its row until it did.
- **An add's start time is a hold, not a pause:** until then Tasks holds each step of its tasks that makes something, on a task not active yet, with `starts_at`, which Start now passes (`tasks.ts`, `startsAt`).
  Its probes run at once, so a question, a sign-in or a private video asks while the person is there, and what fails a download for good shows then too; a task already active goes on, and one tried again before the time waits for it as any other.
  The Dispatcher offers the held step again at the time, on wake and on a jump of the clock, like any timed hold; such a task is left out of the queue's progress until it starts, a `wait` settles on it, and its trouble is about its time.
  Why: Resume all and Resume downloads lift pauses, so a start time held as one would start a planned night's downloads at the first resume.
- **Sleep when done is the core's rule and the app's act: the core says when the queue is done for now and counts down a minute, and only the app on the core's own computer, sent `sleep` and seeing it taken, puts that computer to sleep** (`whenDone.ts`).
  Done for now means no step runs and nothing Arroxy starts by itself is due within the hour, whatever a task's record says: a file still being moved for a paused download, a tool or an update being fetched, files being deleted, old Arroxy's downloads being brought over and a video playing in the app count as going on, and so does a hold Arroxy lifts at no known time, as it is still trying.
  A text being made or in line for it counts as well; one that waits for its site's captions counts as a download held at that site does, so a limit of hours lets the computer sleep.
  A start time always keeps the queue from done, as the person chose it.
  What waits on a person doesn't, nor a hold that may last for days with nothing to do, such as a drive that is away or a release with no date: one of them would keep a computer awake all night for nothing.
  It lives in the core's memory only, so a relaunch never sleeps the computer, and goes off once the app has been gone for half a minute.
  The core takes `sleep` only while it is on, the queue is done for now and the countdown ended less than half a minute ago, turning it off in the same step: a Cancel from another device a moment earlier always wins, one countdown sleeps the computer once, and a computer that slept through its countdown stays awake when it wakes.
  The app also holds off idle sleep, never the display's or a closed lid's, while a start time waits, a video plays in it, or Sleep when done is on and the queue isn't done (`keepAwake`), so a start time works on a laptop left open.
  Ruled out: the app deciding by itself that downloads are done, which another client's Cancel couldn't reach; and working out done for now from the tasks' records, which leave out what runs behind a pause or a question.
- **The queue's pause has one way back, and the pauses under it another: Resume downloads lifts only the queue's own, and Resume all, offered only while the queue goes, lifts every add's and every task's.**
  The queue's record offers Pause downloads while it goes, whatever its tasks do, since that pause also holds links added later and Host's own downloads; ahead of it, Resume all while a task is paused by itself or by its add, with how many it lets go; and, paused, Resume downloads alone, with how many of its Paused section's tasks it lets go (`tasks.ts`, `queueOffers`).
  Resume all reaches the tasks and adds its record was read with, as a set's action does.
  A client says a paused queue once, with Resume downloads beside it and how many tasks stay paused after it, and offers no other resume of the whole queue there.
  Why: a pause and its resume leave every task as it was, so pausing for an hour never starts an add made without starting; a person who sees only paused rows is offered first the one control that starts them; and two resumes side by side would let the nearer one start what was paused on purpose.
  Ruled out: Resume downloads lifting every pause, which leaves no way to undo the queue's alone; hiding Pause downloads while no task could run, which drops pausing ahead of an add or a tool's download; one button whose face the tasks pick, which makes the CLI's pause refuse on some queues; both resumes on a paused queue, reopened only if people ask to start everything in one step from there.
- **A held step is offered again at its hold's time, when an event matches one of its keys, on wake and on a jump of the wall clock** (its hold's time and its keys: `dispatcher.ts`, "A held step is offered again" and "A step is owed an offer";
  of those that a site's line, a proxy that is away, a site that gives no answer or, in the question lane and among one site's look-ups, full look-up slots hold, only the first in line at its time, `Hold.wakes`), and Host emits a resource's slot key when its count changes.
  Owners keep their own wall-clock state and answer it whenever the step is offered: Sites each cooldown and each step's backoff until it ends, Host each tool's setup backoff and Media its processor's backoff while the daemon runs; and at start every ready step is offered once, without stopping, so each held one gets its hold back.
  A cooldown, a backoff, a spent allowance or a site's spacing Sites began, or a processor's backoff Media began, while the clock ran ahead lasts only its own length once the clock is set right, and an account's hour at most one more, never less, and Sites, Host and Media read a Try now against the core's stamp time when the hold began, never the wall clock.
  A hold's keys are at the grain it holds, and one bound to a route also lifts on the route setting changing.
  No engine waits inside a call: an upcoming premiere is a hold, with no engine running.
  Why: neither a restart nor a pause escapes a cooldown, sleep doesn't stretch one, a clock that steps back never makes an older Try now look newer than a hold, an account's rate limit never holds anonymous steps, and clearing a proxy frees what waited on it.
- **Those who wait at a site for the same thing are one line, and give one answer** (`site-gates.ts`; `dispatcher.ts`, "A line (`Hold.line`)").
  A line is a site on one connection, the kind of request, the account it goes out as, and what else has requests wait apart, such as Start now.
  No step keeps what holds its line: each read of its hold asks the site's gate, from memory, so a refusal, a try, an opening and a restart change all of them at once.
  A step is in its line from the moment only the site and what comes after it can hold it, so one that waits for a slot or a tool says that its site is closed, while a sign-in, a start time or a backoff of its own, met before, stays what it says.
  The gate wakes a line when its first may go and tells those in it when their words change, a moment's pause excepted; the Dispatcher then offers the first alone, and one that kept a folder for a turn that was near lets go of it without an offer.
  Once the route, the site's account or the refused sites change, each step in a line is offered again, since its line may be another now; one a Try now let past its closed site is in none while something else holds it.
  Clients read the same of the site itself (contract `GateRecord`), which counts who waits and never names a proxy.
  Why: a hold copied into each step as it asked gave 43 files at one site five answers, and a site that closed had thousands offered again to learn it.
  Ruled out: a line for a whole site, since an account's hour says nothing of the files that go signed out; and the gate as a part of the queue's record, which goes out on every change of the queue.
- **A site that turned Arroxy away is tried by one, and waits longer each time in a row** (`site-gates.ts`, `close`, `holdsBack`).
  What it says decides who waits: asked to slow down, or refusing this network, it is closed to all on that connection, or to an account alone where its rule says it counts by account;
  asking whether Arroxy is a bot, to whoever it asked, signed out included;
  refusing three different downloads in a row without saying why, to that account's look-ups by that downloader.
  It stays closed for as long as it said, else for a guess of 15 minutes, or 30 after the last two, twice as long after each refusal in a row, up to 6 hours; one within a minute of a time it named waits that minute.
  Closed for either of the last two, a newer version of a downloader it refused lets one try at once.
  Its time up, or by a Try now, the first request the site itself answers tries it for all, and the rest wait for that answer: let in, all go on at once, at the usual limits; refused, it is closed again; ended with no word of the site, or with none after ten minutes, the next one tries.
  A look-up is let in once it is through, a file by its first new bytes.
  A page a person opens in Explore tries it as a look-up does, and so does another site's page whose videos are known to be this one's, which opens it only by leading to one of them.
  One that got ready while its site closed, as while it waited for a slot, isn't sent.
  Downloads that other servers send go on once the time is up, and one that Try now lets past the wait tries for no one, since those servers say nothing of the site.
  One such server's refusal holds its own file, for as long as a site's would and twice as long each time in a row (`sites.ts`, `fileRefused`), and a refused picture or subtitles there hold extras alone.
  Once three different files are refused so with none let in since, whatever still runs from before, the site's other downloads wait and go one at a time until one gets through, as where a site keeps failing (`giving-up.ts`); its look-ups go on, and no such refusal ends a download.
  A refusal counts as one more in a row when it comes sooner after the site opened than the last wait was long, so the site's last wait and when it opened are saved, and a restart starts nothing over.
  A refusal of a request sent before the site last closed or opened is part of the same event: it may lengthen the wait, and never doubles it nor ends a try.
  An account that is closed there and its whole site are tried by one request together: refused as that account, the site did answer and opens; refused as the site, the account's own try is left to the next.
  Why: hundreds that wait at a site would all ask it the moment its time is up, and one refused again and again at the same gap keeps Arroxy shut out; four requests out at once are no four refusals; and with a try for each apart, a closed account would keep its site closed for good, since nobody could go and try it.
  Ruled out: a slow start after a site let one in, since one that tries first, the pause between look-ups and the longer waits already keep it from a rush.
- **A site's history is a read of its own, and nothing is decided by it** (`site-gates.ts`, `sites_answers`; the contract's `site_answer`).
  Each request that went out has one row for each answer it got, the server of its file's included, so a person can see why a site is closed and what led to it: when, as whom, by which downloader, for which download, and until when it closed what.
  The newest 1,000 of a site are kept, for 30 days, and a removed download's lose its id.
  `find` reads it by site, a page at a time, and no watch follows it.
  Why not a part of the `gate` record: that goes out on every change of the gate, and each request adds a row.
- **A site that asks whether Arroxy is a bot asks whoever it closed to, never the item** (`turned_away` with `bot`; `sites.ts`, `botChecked`, `pastBotCheck`).
  No other downloader asks after it, and a download asked so has its link looked up again.
  So has one whose link was looked up signed out before, once an account may go: a download goes out as its link was looked up, and would wait for signed out alone.
  A look-up that would go signed out goes on with the person's account where it may use one that isn't closed too, and one alone tries signed out for all when its time comes.
  Who it goes out as is worked out each time it is offered, so those in line change with the site; asked so with the account too, or waiting for a turn with it, one goes again as whichever opens first, while one that went out as the account from the start waits for that account.
  No other refusal, pause or full hour ever moves a look-up to the account.
  It holds neither a video playing nor a page a person opens in Explore, since a site that refuses videos so still serves pages; it holds a pasted link, a list's listing and a name's search as any look-up, and Try now is at hand.
  What an adapter can't tell from the item's own refusal, a page's challenge (`bot_check`), holds the one download as before, and offers a sign-in.
  Why: the question is about who asks, so asking it again for each of a playlist's hundreds learns nothing and may make the refusal last, and while it lasts each would go on to the account after its own refusal anyway.
  The price: after one of a single video after all, the others wait up to half an hour or until Try now, or use the account that long where they could have gone without it.
- **A refusal that doesn't say why holds the one download, until a site gives three different ones in a row** (`turned_away`; `site-gates.ts`, `Pass.unclear`).
  Each waits by itself, half an hour, then an hour, up to six, through a restart too, and goes at once with a newer version of its downloader, on a route it hasn't been refused on or with another account; going back to one it was refused on, it waits out its wait there.
  Any look-up let in starts the count over, and so does a restart, since the count is in memory alone; it is kept for each account and downloader apart, since three posts one can't read say nothing of the videos another does.
  Where an account may still be asked, the account's answer alone counts: a site that shows things only to those signed in would else close to everyone.
  While that account can't be asked, closed or out of look-ups for the hour, a refusal signed out counts as it stands, and the third closes those look-ups until the account may answer again, else each that waits would ask in vain; a sign-in that comes later lets one try at once, or as soon as that account may be asked; the same one going and coming back is no other.
  A downloader's refusal counts as it stands, too, while the link's next downloader is closed or one tries that for all, and once that lets one in, what it closed is open again, since the links it can't read are read there.
  Each refusal counts once.
  A link between two downloaders goes before links added after it (`Hold.midway`): else each of many links would meet the first one's refusal before three had met them all.
  Given by a request that tried a closed site for all, it opens nothing and closes nothing: the next one tries, and the third in a row closes again what they tried, for longer.
  Why: nothing in it tells a dead or private item from a refused network, and one item's must not hold a site; three in a row are seldom all the items' own.
- **An account's limits and refusals are kept by an id of Arroxy's own, which goes on with the next sign-in once the last one has ended** (`site-accounts.ts`; `account-tries.ts`, `sameSignIn`).
  It is the same while the sign-in keeps any of its cookies, and for its last few sign-ins that come back.
  A sign-in that keeps none goes on as the account whose sign-in ended there, one from the same source before any other: with its hour, what the site told it and the person's own numbers.
  Ended means that the site said so, that it was gone when Arroxy looked, or that it wasn't seen again since Arroxy started.
  Where it may well be another account, as when the site never said so, none of those numbers that ask more of the site than Arroxy's go along.
  One that comes while all others still stand, or takes the place of one Arroxy never saw end, is another account, with an hour and numbers of its own.
  Why: a new sign-in to the same account looks just like one to another, and a person's stricter numbers, set to keep an account safe, were lost each time its site asked them to sign in again.
  So a second account signed in to after signing out of the first, Sign in with another account included, is held by the first one's hour: too strict for it, but never a risk to either.
- **Try now is `tryAt`, a stamp time on a task.**
  It passes a backoff or a cooldown on a step that goes out anonymous, and a processor's backoff, letting through once, one at a time, a step whose `tryAt` is newer than the hold's start: success ends the hold for every step on it;
  a site that refuses it again starts it again (see A site that turned Arroxy away), and an error or no answer leaves it as long;
  either spends every earlier Try now on each cooldown the trial passed, even after a look-up's first rows and when the answer names another of the site's limits, so the step waits out its own wait and then the hold instead of going out again on the same press;
  a trial that ends any other way, as when a pause stops it, the site says the item can't be had, or its step goes on to its next downloader, passes to the next such step.
  While one step is a cooldown's trial, after its time too, every other step the cooldown holds says `after_trial`, that it follows if the trial gets through, so Try now on 80 downloads never reads as doing nothing for 79.
  It also passes the wait for an ended live stream's recording (`live_processing`), which holds nothing else: each task pressed asks its site again at once.
  The hold a failed trial starts names the trial's turn in its `tried`, the site's answer to it (asked to slow down again, refused this network again, gave no answer, answered with an error), whether the trial was past a cooldown, a backoff or a quiet host that Try now let it out past as the host's trial, and whether it now waits on a cooldown, a backoff or a quiet host,
  which every client words first, as "Try now didn't get through: …", so a wait that grew after a Try now says why.
  A step on the same cooldown under another identity, which wasn't tried, names no turn; Sites keeps the turn in memory alone, so after a restart the hold reads as one no try started.
  It never passes a backoff or a cooldown on a signed-in step.
  Why: one trial tests the site for every task bound there, and a site that told an account to stop never gets a request from it until the cooldown ends, but on the person's yes.
- **A refused link to a file counts against that link alone, until its site refuses three different ones in a row** (`sites.ts`, `judged`).
  A 403 to a page, or met by a reader made for the site, says at once that the site refuses this network, and holds every step there on the route (`blocked`).
  One to a link that ends as a file does, a video's or a sound's included, and that only yt-dlp's reader for any site reads, is a refusal of that look-up, as any downloader's is, and the site's other steps go on.
  The third different link in a row holds the site as a page's does, once in a count: each link refused after it, new or not, is refused alone, until an attempt there gets bytes or gets through, which starts the count over; so does a restart, since the count is in memory alone.
  So where the site does refuse the network, each such link ends in its own wait for a sign-in, which another network doesn't lift, and which Try now passes.
  For a link a person gave, that wait says that the site refused the link, which may have expired, and offers a new one before the sign-in (`link_refused`; `link_refused_signed_in` where the site has an account, refused too or not to be tried now): it takes the old one's place, and the download keeps its folder and choices.
  A list's entry has no other link to give, so its wait asks for the sign-in alone.
  With a sign-in at hand, such a link asks for the account in the site's one turn, never by itself (see A bare refusal tries the sign-in once); one refused before the site had a sign-in asks for that turn once it has one.
  Why: an expired link held every download at its site, and anew after each wait, for as long as it stayed in Downloads; yet a site that refuses a VPN refuses its files too.
  Ruled out: each new link after the third holding it again, which made a good link behind fifty dead ones wait half a day.
- **Start now jumps the queue but never risks an account:** its lane passes the queue's pause and the turn, Sites lets up to 3 of them past the downloads that may run at once at a site, and Host lets it run up to 3 past each of the network's and the probe's slots but only into the next free CPU or GPU slot.
  A step in the question lane runs the same way, within the same 3, though one that fills in a question takes turns with the turn keys (see A question holds back only the step that uses its answer).
  Such a step runs past the slots first, taking a slot only once 3 run past them, stays past them until it ends or Back in line moves it into its turn, and until then never counts among the site's downloads at once, so a slot or a place that frees is the queue's (`host.ts`, `lease`; `site-gates.ts`, `enter`).
  In the question lane it takes turns at the look-up slots with the queue's steps, Start now's going first: while one of those waits, a slot that frees goes to that lane only if the last one didn't (`host.ts`, `lease`).
  Why: a long paste took each slot that freed, and with it giving way every time, one pasted link would wait for the whole queue.
  Back in line moves each of the task's own steps running past the slots that its turn would hold, so neither a look-up that opens a question nor a list's walk's look-ups, into a slot and under the cap while both have room, and otherwise stops it and readies it in its turn, where it goes on from what it wrote (`tasks.ts`, `sendBack`).
  At a site, up to 3 of them run past the downloads that may run at once there (`site-gates.ts`, `STARTED_PAST`), and Back in line moves each under that number too.
  None of them passes a closed site, a pause or a full hour.
  A site's or an account's next turn after its pause goes to the first in line as it comes up, a Start now before all others, never to a step whose offer was under way by then (`dispatcher.ts`, `ChosenAt`).
  So does a look-up slot that frees, or a place past or beside them, so a list whose look-up frees one starts with its first entry, not with the last, which is being offered just then (`host.ts`, `lease`).
  Why: running past the CPU's or GPU's slots would only slow the others, and nothing a user or an agent starts can get an account banned;
  a download started now never holds back the one ahead of it;
  and one sent back waits for its turn rather than running beside the one ahead.
- **Each resource has slots of its own: a probe, SponsorBlock's segments and a download's extras (its thumbnail and subtitles beside the main file) take a probe slot, never a download's, and no share of the speed limit, and a step that only copies streams, such as merging, takes none;**
  How many each has is a setting, unset meaning Arroxy's own (`settings.ts`, "What each resource takes when its setting is unset").
  Why: a transcription never waits for downloads, a pasted link is looked up while downloads fill their slots, and a download's small extras never wait behind the next download's turn.
  A site where none of these runs starts one beside full probe slots, up to 3 in all (`host.ts`, `ASIDE`), while no site runs more in its turn than the slots.
  Why: a look-up as an account takes a minute or two, most of it spent on that site's own pauses, and two of them held back every other site;
  more slots would only have let one site run more at once, since its gate spaces look-ups and doesn't count them.
- **Sites paces each site's requests, probes included,** by three numbers each site has: downloads at once, the pause between look-ups, and look-ups an hour (`site-gates.ts`, `limitOf`, the one place that decides them).
  The hour counts what goes out on one connection, and is kept over a restart, as is a pause, whatever began it, but one of seconds that only a download, subtitles or a picture did (`keepPace`).
  Each kind of request has its own: a look-up, and a search for a name, waits out the pause and counts in the hour, not among those at once; a download counts among those, and waits out the pause only where the site itself serves its files (`Rule.filesApart`); subtitles and pictures have light limits of their own, 3 at once; a video playing has none.
  As an account, subtitles and pictures keep its pause too where the site itself serves the files.
  An account's pause counts from the latest start as it or later request of a look-up, and while a long list is read its entries' look-ups go between two of the list's requests, about one in three pauses (`Pass.asksAgain`).
  Why: the site sees requests, not look-ups, and a list's first file was asked for together with the list's own last page; yet the files of a list of thousands shouldn't wait an hour for its end.
  An account keeps to numbers of its own within the site's, so a second account adds no speed.
  Why: a site counts what it is asked, not how many files come of it, and one number for all let long downloads hold back look-ups and an hour of 100 mean 50 videos.
  The first 3 look-ups a person waits on, one after another, skip the pause, and each pause that passes with none sent gives one back, as an account the longer of its pause and the site's; they count in the hour all the same.
  Why: a pasted link starts at once, and a long paste still goes at the site's pace.
  A person's own numbers go before Arroxy's, for one site, one account there, or, as the setting `other_sites`, every site Arroxy has no rule for; an AI agent makes a change that asks for more than now, taking back a person's stricter number included, only with the person's yes (`limitsOk`).
  An account's numbers go with its sign-in when that is reset, never on to the next account; a sign-in that ends otherwise leaves them to the next one there (see An account's limits and refusals).
  Names are searched for at most 100 an hour at one site, all lists together, and wait at a closed site as any look-up does.
  Why: a pasted list is hundreds of requests at once, and each found name costs more to download.
  Each attempt, a probe's or a fetch's, carries the least pause, a third of it where a person waits on the look-up, which the downloader applies to its tool's own requests, and the download connections setting, capped by the site rules and at one signed in.
  One exception: gallery-dl spaces every TikTok request at most 4 s apart, a post's, a profile's walk's and a list's, signed in too, since it answers TikTok's challenge with a cookie that lives 5 s and asks for the page again only after the spacing, so a page read under a longer one comes back empty (`gallerydl.ts`, TikTok's spacing).
  Why: a gallery's listing is spaced like its downloads, adapters never read the site rules, and no total can hammer one site or risk an account unless a person chose so.
- **A download speed limit is a setting the downloads share, and the core tells each running tool its share as it changes** (`shares.ts`; `docs/adr/0017-running-tools-told-their-share.md`).
  Twice a second it shares the limit out anew: a download that uses less than an even part leaves the rest to the others, so one alone gets all of it, Start now's extra ones are within it, and a new limit holds within seconds, with no download started again.
  A tool learns its share, and says what it used, through an add-on Arroxy's builds of yt-dlp and gallery-dl carry (`packages/engine/share`), which puts one budget for the whole process in the place of the tool's own rate.
  Both places it takes are inner parts of those tools, which a new version may move, so a test with the real tools holds each version to it.
  A download begins at the limit divided by the slots, or by the downloads that run where Start now made them more, passed as its tool's own rate, and gets another share only once its tool has said what it used.
  One that never says so stays at what it began with and is counted as using that: a user's own tool that the add-on doesn't fit, and a stream yt-dlp hands to FFmpeg, whose speed nothing holds.
  The others make room for such ones, but keep half their part by number, so none stands still: with more of them than slots, or one that began under a higher limit, the total passes the limit until they end.
  Host's own downloads, a tool's first setup, tool updates, models and Arroxy's own update, are outside it, as the setting's text says; Pause downloads is what holds them (see While the queue is paused).
  Why: a person limits what they download, and a low limit would bring a tool's security fix late and hold up a first download for minutes.
- **A download follows a speed limit of its own beside that share, and goes at the lower of the two:** its task's, else the nearest list task's above it that has one, else its add's (`tasks.ts`, `speedLimitOf`).
  It is a field of the task and the add, no choice: a profile describes the result, and a speed limit isn't part of it.
  A list's is for each download under it, not for their sum.
  Changed while its download runs, it holds within seconds as well, but for a download that can't follow its share: there it holds from the next start, and the task's record says so (`speedLimitLater`).

## Failures

- **A failure always means a person must act;** whatever Arroxy expects to lift, by time passing or by something it can see happen, such as a sign-in or a folder coming back, is a hold.
  A notice or a failure is a code with parameters and the actions that fix it.
  Every failure, hold and notice code belongs to one cause, such as network, site, sign-in, folder, tool or choice, which `find` filters and groups by; a notice that reports another code, such as an extra not made, takes that code's cause.
  What only the user or their client can do, such as getting access for the signed-in account, signing in to a site or picking a folder, is in its code and parameters, such as the site, as it is in a hold only a person lifts, such as a full folder; each client carries it out and sends the call it leads to, or says why it can't.
  A full drive is a hold too: the step whose write met it waits for the room it still needs, which for a cut or conversion is its inputs' size, or more than its last run had written; with that much free already it tries again, after a longer wait each time.
  The drive with the core's own data, full, is the core's: a press fails at once with why (refusal `disk_full`), and one notice of the same name stands on the core's record (`full-disk.ts`) from the first write refused until there is clearly more room, or nothing was refused for two hours, when the downloads that wait to write try again.
  Why: only a person can make room, and a small write lands on a drive that has none for a large one, so an end at the first write that lands would have the notice come and go.
  Any module call may return notices.
  Why: the user acts only when Arroxy has nothing left to wait for, every surface meets the same fix, and "the ones that failed because of the network" reaches the failed and the held tasks alike, each saying who moves it next.
- **Retry all failed: the queue's record offers Retry while any download failed, reaching every failed task the verb takes, those removed at their site left out, as Retry on each would** (`tasks.ts`, `retryFailed`).
  Why: after a fix, a person retries hundreds of failures in one action on any surface, never one per task or a filter and a selection first.
- **Only a sign-in getting past it makes a wait, never a failure: a site refusing the signed-in account, wanting a sign-in from a browser it knows, or whose sign-in is Off waits for a sign-in (`sign_in`), which goes on by itself once one comes.**
  The failures that said so before (`age_restricted` and `members_only` after an account tried) stay in the contract, since a database an older core wrote keeps them: such a task reads and retries as it did, and no newer core makes one.
  Why: a person who signs in, or turns a site's sign-in on, has nothing more to do, however many downloads waited on it.
- **Try now goes out as the person's account past what closed a site only on their yes** (`accountOk`; `Hold.tryAsAccount`, `site-gates.ts`, `passes`).
  It is an action of its own, `try_with_account`, marked `confirm`, so every client asks first;
  its dry run says what it may cost (`account_at_risk`), or why it asks where the download was added from outside the site (`account_from_elsewhere`; Sign-ins, "A download the browser extension added asks");
  without the yes the write is skipped as `account_unconfirmed`, and the MCP adapter asks in the host's form, never taking the yes from the agent.
  The yes names the sites it was asked for, and for what was added from outside them the very sign-ins (`accounts`), so one for a set never counts at a site the person wasn't told of, and is kept with the account they had there.
  A press with it passes the account's wait alone, never signed out's, so a look-up a bot check sent on goes out as who the person was asked about.
  It holds for that one press and until the download is started over, kept apart from `tryAt` and in memory alone: a press made for a signed-out download may go out as the account later, as after a bot check, and never gets past a closed account; and one a restart finds unused asks again.
  It passes a closed site and the wait of a file its own server refused, never a back-off after an error.
  Else it is a Try now like any other: one goes for all, and a refusal starts the wait again, longer.
  A limit that says when it resets is passed by neither.
  Why: a site may lock an account that asks while it is told to wait, which only its owner may risk.
- **A wait a newer downloader or time may lift goes on by itself, one download at a site first** (`site-tries.ts`).
  A ladder whose downloaders broke on the page, but any that read it and found nothing, signed in or out, an entry's too, waits for a newer downloader (`page_unread`), and is tried again meanwhile at growing gaps of an hour to a day, but one an answer's code names a failure for, such as a post read with no file, ends in it where no sign-in is left to go on to.
  One its site refused without saying why waits for time alone (`turned_away`, see A refusal that doesn't say why).
  Both keep their turns, each downloader's version tried and when they go again, so a restart asks the site no sooner, in `sites_identities.why`, in the form a wait for a sign-in had, so one an older core kept reads as what its turns say;
  one kept before cores told a site's answer from a downloader's breakage is tried once more, at the site's pacing, so that one the site did answer ends saying so.
  A sign-in lifts either where the ladder would have gone on to it, and stays the smaller choice; a `turned_away` met signed in, at a site there is no way to ask whether it still knows the account, offers one too, since the sign-in may have ended.
  Entering `page_unread`, and Try now on it, look for a newer tools list at once (`lookForNewerTools`).
  Of a site's downloads that wait for a newer downloader one tries first: read, it lets the rest go at the site's pacing; three in a row the new version can't read leave the rest for the next, and Try now passes that.
  "First" is told apart by the site, the route and the downloaders that read the link, since a site's posts and profiles may go to different ones, and each has versions of its own; another identity's downloaders are no newer version.
  A page three newer versions couldn't read either ends as `not_read`; a list inside another ends so at once, so the list around it goes on without it.
  Each hold says when Arroxy last tried or looked for a newer list and when it next does (`Hold.check`), and a step trying again says what it is to get past (`Step.again`), so a client shows the wait and the try as one.
  `turned_away` isn't `blocked`, which holds every step at the site, signed in or not, until its time.
  A block on a look-up that went signed out, at a site the person has a sign-in for, offers to always use it, from the next try on, since a site that shows an item only signed in may refuse the same way.
  One on a fetch doesn't, since a fetch goes out as its data was looked up, nor does one whose next try would go signed out anyway (`Hold.followsUse`).
  Arroxy tries the account by itself at a block in one case, a site it has no rule for (see A bare refusal tries the sign-in once): at a site with rules, whose adapter tells a wall from a refused network, a block is the network's, and an account used from an address the site distrusts may be locked.
  A link to a file refused alone is no block, but asks for the account by the same rule (see A refused link to a file).
  Why: a page no downloader reads is most often one a site changed, which a newer version fixes within days and an account doesn't; the tries meanwhile heal a page the site served broken or half made, which passes by itself; hundreds that wait at one site then ask it once, not hundreds of times; and a page with nothing to download still ends.
- **A bare refusal tries the sign-in once, at a site Arroxy has no rule for, before it blames the network.**
  Such a site's 403 may mean "signed-in people only" as well as "not from this network", and nothing in it says which.
  A signed-out look-up it refuses goes on signed in when the site has a working sign-in, under the account's pacing, with both turns in What Arroxy tried.
  Read, the download goes on with the account and no block is made; the site's next download starts signed out again, as `sign_in_use` says, and goes on the same way.
  Refused again, the block holds the site as any does, naming both tries, and Arroxy doesn't try the account again by itself.
  It still offers to always use the sign-in, the person's own choice: the refusal may have been a café's network, and at home, on the same direct route, the account may work with nothing else to say so.
  One download at a site tries at a time, and the rest, those not refused yet included, wait for its answer, so a list of hundreds spends the account once to learn that a page's refusal stands.
  An account refused so isn't tried again for a bare refusal at that site on that route, by any download and after a restart too, until it opens a link there, the site lets a signed-out look-up through, which gives one more try, or the site has another sign-in, one that keeps none of that one's session cookies, since sites renew some of them on a visit (`account-tries.ts`).
  Refused so in any words, as by a check that it is a person, it is the same block; a wall that says who may see the item, or a page no downloader has a reader for, is about that item alone.
  While a block stands no step starts at the site, so none tries the account; the one that tries when its time is up goes signed out.
  **A link to a file takes the same turn, but only the third different one in a row that the account is refused ends its tries there:** one such refusal is most often that link's own, and nothing in it tells a dead link from an account that doesn't help.
  No block follows it, unless it is also the third in a row the site refused signed out: the link waits for the person, with the sign-in and Try now as its fixes, and so do those the account may not be tried for.
  Try now gives three more tries, however many links are pressed at once, the last kept for a link the account hasn't answered yet, so each press gets further.
  A waiting link the account wasn't refused for itself also goes on by itself once the account may be tried there again; one it was refused for waits for the person, after a restart too.
  A person's own link that stopped working asks for the account by the same turn, and ends stopped where it may not be tried.
  **What the account answered each link is kept with its download,** through a pause, a Retry and a list's entry becoming a download of its own: one it opened goes on with it whatever other links it is refused for since, and never ends, or waits for another sign-in, for want of a turn.
  A fetch never does this, since it goes out as its data was looked up; nor does a look-up to watch, or a site whose use is `always`, which went signed in from the start.
  Why: a person who signed in at such a site expects Arroxy to use it there, as it does where a site asks for a sign-in; and a site that did refuse the network sees the account from a distrusted address once, not once per download or per retry.
  Ruled out: ending the account's tries at one file's refusal, which let a dead link hold up every good one behind it; and trying it for each file, which sends hundreds of refused requests with a person's account.
  Ruled out too: the same at sites with rules, whose own words already say when an account helps; and asking the person each time, which "Always use your sign-in" did, and which leaves a list waiting for someone who may be away.
- **A list stops asking with an account that doesn't help** (`list-accounts.ts`).
  Where a site refuses its entries signed out, each would go on to the person's account, so a refused profile of hundreds spent the account's hour, and those after it, on one and the same answer.
  Once the site refused three different ones in a row by name with the account too, as TikTok's of a post that may be removed, the rest end with what the site said signed out, offering a Retry signed in, since three posts may all be gone but a profile seldom is.
  An entry the account opens begins the count anew, and is never kept from it itself; another account, list or route has a count of its own.
  Many are often in line for the account when the answer comes, so each is asked about again as its turn comes, one let go with others counting what came since.
  A person's press, Retry or Try now, on an entry or a Retry of its list, asks with the account again, and stops after three in a row too, however many it reached: all it reached carry one stamp, and only refusals since count.
  An entry kept from the account says nothing of it: its turns are its own, signed out.
  It is kept in memory, so a restart may spend as many tries again.
  A link a person added goes to the account by itself as ever, and an account the person chose to always use is asked for each entry.
  Ruled out: counting per site, as a bare refusal does, since at a site with rules one profile's refusal says nothing of another's.
- **A tool's fix retries every task that tool failed: Set up again, Use Arroxy's own and Use your tool each retry every task failed with a failure naming that tool, and the write's report says how many** (`tasks.ts`, `toolFixCall`).
  Why: the tool is every task's, so fixing it from one failed row leaves none of the others failed for it.
- **A set named by one trouble offers that trouble's fixes, each reaching the whole set: a fix's write on its own task becomes the same write with Retry on the set** (`tasks.ts`, `setFixes`).
  Retry beside a new folder carries each task on there as it needs: one that ended retries, one whose folder still changes takes it now, and one a downloaded part fixed starts over there only where the write also says Start over, since that deletes the part, so the action's `deletes` mark and a `noDelete` call see it; a set's fix says it whenever the set holds such a task.
  Why: a full drive or a site's sign-in holds hundreds at once, and one action on their trouble moves them all.
  Ruled out: fixes on any hand-picked set, which would read every task's record on each change of a live set's actions.
- **A link that stopped working keeps what was downloaded and waits for a new one** (`link-state.ts`, the rules; `tasks.ts` runs them).
  It holds for a person's own link to one file alone: any other download's item is looked up again for a fresh address, which such a link has nowhere to get.
  Refused in a download, the link is asked once more, since a site may answer so once; refused again, the download holds `link_stopped`, which only a person lifts, with a new link or Try now, however long it takes.
  A sign-in is asked for only where the site itself asks for one: a bare refusal of a link that worked is an expired link far more often than a wall.
  A sign-in at hand is tried before a refusal counts as the link's end, and one the site says it signed out since waits for a new one; a downloader that broke says nothing of the link.
  A new link is asked first whatever its download had coming, a start over included, so nothing kept goes before the new link's file is known.
  One that leads to another file, or whose site can't continue this one, is refused at once, and as late as the first new bytes, where only the site's second answer shows it: the link before it is the download's again, and it waits for the person (`givenLink`, `newLinkRefused`); where the refused one's site can't continue the file, the hold offers Start over from it, by the person's own press.
  Try now asks the stopped link itself by the same rule: where its file can't go on, or changed there, the download goes on waiting, and offers Start over.
  Start over asks its link first too, whatever else changed since, and once that answered it is a new attempt as any, so it takes the choices of now, such as another folder.
  Where the folder with the kept part can't be used, as on a drive that is away, it asks nothing and begins anew.
  Why: the wait says that what was downloaded is kept, so from then until new bytes come nothing goes unasked, but at a site that refuses the comparison, where only the tool's own request shows that the file changed (Engines, "A downloader never goes on").
  Where the site of a download that never waited so answers but the file can't go on, because it changed there or the site can't continue one, it is asked again a little later (`ASK_AGAIN`), then the file starts over by itself with the notice `started_over`; what it had is deleted first, once the link has just answered (`Sites.fetch`; Engines, "A downloader never goes on").
  It does so at once, then after 5 and after 30 minutes (`OVER_WAITS`), and then fails with `started_over_often`, whose Retry is the person's.
  Where its drive lost what a finished fetch wrote and the downloader's notes went with it, the site isn't the cause: the file starts over without the site being asked twice, from a new link to the same file too, with the notice `started_over_drive`.
  Such losses are counted as any download's are ("When a drive is gone, full or silent").
  A part known to hold two versions of the file is as useless to any link: a new one to the same file is taken, as is its own asked again, and the file starts over from it.
  Why: bytes are the one thing here that can't be asked for again cheaply, so nothing is given up on one answer; and a site that breaks off every time must not send the same gigabytes for ever.
  Ruled out: a failure, whose Retry would ask the same dead link; keeping the old bytes beside the new ones, which needs the room twice.
- **An error's class stays inside the module that runs its engine.**
  In Sites, an adapter classifies its tool's errors, and the class, never the code, says what the resolver does next (`sites.ts`, "What an attempt's error becomes outside Sites").
  In Media, a processor's errors are final or retry after a backoff Media holds for.
  An unrecognized error is final in Media.
  In Sites a look-up's is the site's answer (`answered`) where the tool raised it on purpose, and the downloader's own breakage (`unreadable`) where the tool didn't expect it, which each adapter tells by its tool's own mark, such as yt-dlp's request to report the error, or by its words where the tool has none, as gallery-dl (`gallerydl.ts`, `BROKE`);
  a fetch's ends the step in the same failure, but is the site's answer only where it can't be the drive's, since what a fetch wrote before its site refused it is trusted.
  Outside these two modules there are only holds, `gone`, failures and a replaced offer.
  Why: no engine's codes leak.
- **A probe's ladder that no downloader read the link in ends by one rule, from the turns of the step's identity** (`sites.ts`, `endOf`), first match:
  every downloader said it doesn't read the link, `unsupported_link`;
  a downloader's own allowance is spent, the `allowance` hold until it resets;
  signed out, at a site whose sign-in is on and was never tried for the item, an answer a sign-in may change (a refusal, a page read empty or not read, an answer no rule knows, a private item read as gone), the sign-in, from the top of the signed-in order, waiting for one where the site has none, with why kept with the switch,
  but where the turns say a newer downloader or time may lift it, that wait instead (see A wait a newer downloader or time may lift), unless the site refused the item in words with a failure of their own, as TikTok does a post that may be removed: with no working sign-in, that failure at once, offering one;
  and where the site has no working sign-in, a preview alone, or, where it refused none, an answer no rule knows, or a page every one read empty, ends as it does below instead, offering the sign-in, waiting first for a read of the browser that is still to say;
  signed out, refused with no more than a status, such as a plain 403, at a site Arroxy has no rule for, the site's working sign-in, once, before the refusal counts as a block, for a download a list added too; with no working sign-in, its own mode Off or a read of the browser still to say, the block (see A bare refusal tries the sign-in once);
  an item the site itself says is private, of a link a person added, waits for the sign-in as any wall does, while a list's entry ends gone;
  a private item every downloader that read the link found gone ends gone where the site has no working sign-in, waiting first for a read of the browser that is still to say, and one another downloader couldn't read, found nothing in or was refused waits for the sign-in, since signed out a real profile and a mistyped one can read alike;
  a ladder that only a probe's ceilings stopped backs off, since a ceiling says nothing sure about the page;
  signed in only after a bare refusal, and refused again in any words but a wall's that says who may see the item, the block, naming both tries;
  signed in, turned away by a site that still knows the account, doesn't answer that either, or gives no way to ask, the wait for the site to take the connection again, tried with the same account at its time and with another at once, unless the refusal has a failure of its own, as TikTok's of one post, which may be removed: that failure at once;
  signed in after any other refusal, a wait for another sign-in, with the account's reason (`refused`, `no_access`, `account_age`, `account_members`, or `user_agent` where the site wants a source that knows its browser), never asking again by itself with the sign-in it refused; with the site's sign-in Off, the wait for a sign-in, whose fix turns it on;
  a site that gave only a preview of the item, as SoundCloud gives 30 seconds of a Go+ track, a failure at once (`preview_only`), the account's own answer where one tried; the preview is never downloaded, since it would read as finished and as had already, and is no wait, since a person with no membership would keep it forever;
  an answer no rule knows, and no refusal beside it, a failure at once, in the site's words (`site_answered`);
  a page every downloader read and found nothing in, a failure at once (`nothing_signed_out` where a sign-in may show more, else `no_files`);
  either offers the sign-in only where a Retry would go on to it, and gives way to a failure an answer's code named, such as the files Arroxy can't make;
  otherwise that wait too where the turns say so and no answer's code names a failure, else a failure: `not_read`, or the failure the last answer's code names, which Retry tries again.
  Before that rule, a downloader whose tool the system refused to run, which had no turn, ends the ladder `tool_refused` (`sites.ts`, `ladderEnded`), unless another brought the site's own word (a refusal, gone, an answer, a spent allowance) or was only stopped at a ceiling: it may have read what the others couldn't.
  Only the task's own probe goes signed in for a page read empty or not read, or an answer no rule knows. A list's entries and the tasks it adds normally go signed in only for a refusal or the site's wall, so a downloader that breaks never sends a whole list to the account.
  YouTube Music can report a track as gone when an account can play it.
  It says so of each track of an album it offers in a country to accounts alone, with no word of the country.
  With Also for a better file and a working sign-in, a list's missing Music tracks, including ordinary YouTube links from an album, are asked for once more signed in, paced as any request with the account.
  Four in a row that the account doesn't get either end the asking for that list until restart, so a list of removed videos doesn't spend the account; one it gets starts the count again.
  A request that got no answer, or was told to come back later, counts for nothing.
  The wait for a sign-in carries why it is asked (`SignInWhy`: the site's own reason, or `unknown` where every downloader had its turn, or `expired`, `chosen`, `own_list`, or the account's reason above, with the hash of the sign-in it refused) and the turns before it (`Tried`), kept with the switch in `sites_identities.why` so the wait says the same after a restart;
  the failures this rule ends in carry the turns too, but those that say all there is to say: that nothing is there, or that the site gave only a preview.
  Of a refused link to a file it says `link_refused` or `link_refused_signed_in` instead, worked out as the hold is made and never kept (`saidOfLink`).
  The core computes both and clients only word them, a line for each turn under the reason, never building a reason from a trail.
  A downloader's allowance is that downloader's alone, kept per site, route and downloader (`sites_cooldowns.downloader`): its turns are skipped without starting its tool, recorded as `allowance`, so the next downloader reads what it can while the shared key is spent.
  A key of the user's own for a site whose downloader shares one (`site_key.<site>`, today Tumblr's for gallery-dl) is a secret: it reaches the tool only in a config file of the run's own, never on a command line, is served as set or not set, and is left out of every log and failure; setting, changing or unsetting it ends that site's spent allowances.
  A probe that announces more than five waits in a row, each longer than its own spacing between requests, with no row or progress between is stopped as silent (`too_slow`), since a tool's announced waits are not silence but can go on without end.
  A wait whose cause Arroxy only inferred (`unknown`) or the user chose (`chosen`) is passed by Try now, which runs the item's signed-out ladder again from its top, once; a wait on the site's own word is passed by nothing but the sign-in.
  But a wait for another account than the one the site refused (`refused`, `no_access`, `account_age`, `account_members`) is passed by Try now with that same account, until the site answers it once (`triesRefused`), and the window offers it on Explore's page once Get access opened the site there.
  Why: the person may have joined the channel or confirmed their age, as Arroxy asked, which the site tells no one, and an account asked again unasked would spend it on every download it can't see.
  Why: a downloader's failure says nothing sure about the site, so the sign-in is asked only when the site said so or every downloader had its turn;
  and a site's own words, whatever they are, tell a person more than a wait for an update that can't help, as most lines no rule knows were (2026-12-24, 20 sites' readers).
  Ruled out: trying an answer no rule knows for a day more, which keeps every dead link in the queue; and a rule for each line alone, which reads a site's next wording as a broken downloader.
- **No command line Arroxy starts says what a person downloads:** links reach yt-dlp and gallery-dl, and a finished file's tags reach FFmpeg, in a file of the run's own that only its user may read, as a proxy's address does (`packages/engine/src/privateFile.ts`, `ffmpeg.ts`, `filedTags`).
  A downloader's lies in the attempt's scratch folder, deleted with it and at each start; FFmpeg's lies in the work folder and goes after its pass.
  gallery-dl takes an empty file for a link that holds nothing, so a run that never says it started on its link fails (`gallerydl.ts`, `unlinked`).
  yt-dlp hands some streams to FFmpeg with their address and cookies as arguments, so yt-dlp reads each stream itself, unless its playlist, read first, is one it can't (`ytdlp.ts`, `readByYtdlp`).
  What stays is that last case, the address of any other stream it hands over, with the cookies its site gave a visitor, and the names of files and of their tracks.
  Why: any other user of a Mac, and by default of a Linux computer, can read a command line, and a link may carry a key its site gave the person.
- **An error met while the step's route is down or its folder is offline or full becomes that hold and costs no attempt:** Sites checks the folder with Host's `folderState`, per step, as Media checks its folder, and its route with Host, which keeps whether each route answers for a site's attempts and Host's own setup of a tool alike (`routes.ts`).
  Try now never passes `route_down`, which the recheck or a route change lifts.
  A proxy that takes connections but refuses the account in its address, or wants one where it has none, holds every request on it as `proxy_refused`, for a person to put right, and only on the proxy's own word: HTTP's 407 or SOCKS5's refusal, asked for by the core alone, naming no site (`proxyCheck.ts`).
  It is asked again at a Try now or once an hour, not every 30 seconds, since some proxies lock an account that is tried wrongly often. Whatever else it answers leaves the site's or the route's own wait.
  One limit is known: through an HTTP proxy, a plain `http://` link's 407 comes as if from the site, so that link alone never leads to the check; once any other request did, it holds too.
  Why: the tools' errors say only that nothing answered, so a wrong password read as every site being down.
  A folder on a volume this core has never seen mounted, or a path its OS can't hold, is a failure whose fix is picking a folder, never that hold (`host.ts`, "A folder on a volume never seen mounted").
  Why: an unplugged drive waits instead of failing 200 tasks, and a warm instance serving several folders holds only the step whose folder went away.
- **When a drive is gone, full or silent, its downloads wait and go on by themselves once it is back; when it reports an error, Arroxy tries again for some minutes, then stops that download, names the drive by its folder and offers Retry.**
  Nothing is called finished until its drive says it has it, nothing is deleted only because the drive is silent, and one drive never holds up downloads to another (Subprocesses and files, "The core touches files only through Host's file service").
  One limit is known: a download whose drive falls silent keeps its slot and its site's place until the drive answers, so once such downloads fill either, the next one waits whatever its drive.
  A fetch's error of its drive holds it `drive_error` for each of a backoff's waits, then fails it `drive_failed`; a try that gets further than any before it starts the waits over, they are the drive's alone, whatever its site made the download wait, and a restart keeps their count.
  An error of its drive as a finished file is put in its folder waits the same, the file kept and named anew at each try, so it isn't downloaded again unless the drive may hold it empty; a restart starts these waits over, and leaves a file already at its name there, since it may have been the person's before.
  Every download also counts how often its drive lost what a finished fetch wrote (`driveLost`), since the file is then fetched again: past the fourth loss it fails with `drive_failed`. Only a person's Retry, start over or new link, or another drive, starts that count again; the drive leaving and coming back doesn't.
  An error no wait changes fails it at once: `drive_failed` where the system refuses the file, `file_too_big` where it says the drive takes no file that large, or before anything is written where the drive's kind and the file's size are known (`Plan.largest`).
  Why: a loose cable or a sleeping hub passes by itself, but a failing drive needs a person, who otherwise read of a site that was well.
  Ruled out: trying for ever, which says nothing is wrong; and code for a fault that neither loses a file Arroxy called finished nor holds up downloads to other drives, which gets a clear message and Retry.
- **A download that got no answer says a VPN or proxy may be needed if the computer is online, and never that anything is blocked,** with the route as its fix:
  a tool's (`no_connection`'s help, and `tool_unreachable` from its second failed try) and a site's step from its second request in a row that got none (`no_answer`, counted in memory alone, so after a restart it says so again from the second).
  A request got no answer when its engine marks the backoff `noAnswer`: the name didn't resolve, nothing listened, or the connection timed out or was cut, never a site's own answer, such as a 503, which no VPN helps.
  Why: the core can't tell this computer offline from a network that blocks a server, which a user in a country that blocks sites otherwise meets as a retry without end and no reason;
  one passing timeout says nothing, so a step's first backoff stays plain.
- **While something waits for want of an answer, the core offers a proxy this computer has and the route isn't on, and only a press takes it** (`proxyApps.ts`, action `use_proxy`):
  the proxy the computer is set to use, where the route setting isn't Like this computer and that proxy would carry the site, else a proxy app on one of the ports such apps use by default, looked for at most once a minute.
  The look stays on this computer and names no site, and it never says which app it found, since a port doesn't prove it.
  The press is an edit of the route setting with `ifAnswers`: the silent server, a download's site or the one a tool comes from, is asked once through the new route, before the write takes its lock, and the route is set, for every site, only if it answers and nobody changed the route meanwhile.
  Taking the computer's own proxy sets the route to Like this computer, never to that proxy's address, which may hold an account: what the computer sends around its proxy goes directly from then on, and everything does once it has none.
  What the route was before is kept until a person sets it themselves, so once that proxy takes no connection, as with its app closed, its wait offers the way back to exactly that (`go_back_route`), never to another route, and none where that leads to the same proxy; the core alone knows it, since an earlier proxy's address may hold a password.
  Why: a person whose network blocks a site often has such an app running but not as the computer's proxy, and otherwise has to know its address.
  Ruled out: asking the site by each route before the press and saying which answered, which would leave the user's route (`docs/adr/0011-every-request-on-the-users-route.md`); setting the route unasked; and Tor's ports, since who runs it chooses what goes through it.
- **A step that keeps ending with the same error says how many times in a row, from the second, with the tool's own words for the latest, while it goes on trying** (`failing`, counted beside its backoffs, so across a restart).
  Same means the same downloader and the same error code of its adapter's, a drive's errors aside; another error, a request that got no answer, the site asking to slow down, or progress past any earlier attempt's starts the count again.
  Why: a download that can't work otherwise reads as about to go on, for good.
- **A download that keeps failing gives up** (`giving-up.ts`; `kept_failing`), its step ending as any that fails does.
  Only errors that may pass and that the downloader ended with count, and one that asks for fresh links where those met it too, but for an extra's: never no answer, a wait the site named, any other refusal, a drive's own error, or a try the user pressed for.
  It is this download's own after five alike in a row, about 13 minutes, where another finished the same kind of request since the fourth, on the same route, signed in or out alike and into the same folder; otherwise it ends after as many as an hour, a day (as shipped) or a week of trying makes (`give_up_after`), the waits growing to an hour; with `never` it doesn't end, by either rule.
  Once three different downloads failed so since one last finished, those that haven't tried there wait (`site_failing`) unless one there gets bytes.
  They are let in one by one, from the head, the end and the middle of the line in turn, each after a tenth of the time that has lasted, from two minutes to an hour;
  the first that gets through lets all go, and it then takes twice as many failures to hold the rest again, up to 200, or three once two finished with none failing between; one that tried goes on at its own times, so only those that tried ever end so.
  When its downloader has another version, each download that gave up is retried once for it, by itself; one in a list the user paused, at the first start or version after that goes on, and one in a list they cancelled since, never.
  Why: a download that can't work was tried every ten minutes for good, and thousands at a site that is down each by itself.
  Why the fourth: a line or a drive gone bad gives every download the tool's general error, and one that finished just before it did says nothing of the tries after; with it, a quarter of an hour of that ends none.
  Ruled out: one download that tries for all the others, since a dead one would hold up a site that works; a time instead of a count, which a night's sleep would use up; and letting them in at the times a failed one tries again, or always from the head, since dead ones often stand together and held up the good ones behind them for hours.
- **A host whose steps get no answer goes quiet on its route, and every step bound there waits on it together, starting no tool, until a check finds it answering and one step's first bytes, or any word of the site's own, wake the rest** (`routes.ts`, host liveness).
  The first step offered once the wait since the last check is over has the host checked, one check at a time, with one request through the route, and a check that passes lets one step out alone as the host's trial, first one whose Try now has had no answer yet, as does a direct check that fails on a link host the name servers say doesn't exist, whose tool then fails it as not found;
  its silence makes the next wait longer (10 s, 30 s, then each minute), a failed check doesn't, and Try now brings the check forward.
  No offer waits on the check, since a host that drops every packet takes seconds to stay silent and the queue makes one offer at a time.
  Why: the network coming back moves every download within seconds with no one acting, an offline computer runs no tool (or one for a host whose check had passed), and a site the network blocks by name costs one try a minute, never one per download.
  Ruled out: an OS online event, which Node lacks and the daemon can't take from Electron, and which no router or VPN coming back raises; and waking on any request answered alone, which never comes while every step waits.
- **A task's main output is required; extras are optional.**
  An extra waits like any step, but one whose step fails ends as a notice whose action makes it again; how one held for what Tasks doesn't wait out ends is Tasks' (`tasks.ts`, "The holds an extra waits out").
  One that failed the same way four times in a row, over some three minutes, holds nothing back any more once the download's own files are here: the media is made and delivered without it, with that notice.
  A subtitle track that came is made and delivered whatever becomes of the others, which one notice names together (`subtitle_tracks_missing`); a subtitles-only task goes on without some so too, once another came.
  An extra fetched over the network gets a step of its own, which starts from the offer's data like any fetch, and Media never folds a transcript into another output's pass.
  SponsorBlock's segments come in a step of their own; a video with none yet, or whose step is still held after a bounded wait, is delivered at once, uncut, with a notice whose action is Cut again.
  A song's lyrics do too, and a song whose look-up found none, or waited two minutes for an answer, is delivered without them and without a notice: its result says how the look-up ended, and an action on it asks lrclib.net once more.
  Why: a rate-limited subtitle never holds back or costs the video, nor keeps its task from done for hours; and a new video's segments, which viewers report after it appears, never hold it back.

## Library

- **`begin` is Library's one gate before each step that makes a task's main output** (a fetch, a pass, the delivery, or a pass for a file on disk), and before a file on disk that needs no pass is recorded as its own result: it answers `had`, a hold on another task's making record, or records the result being made (`library.ts`, "The gate before each step").
  A task keeps its making record while its work folder holds a complete file of its picks, through pauses and every hold, and calls `abandon` when it ends without the main output or holds no such file any more.
  Why: a second task for an item being made ends as a duplicate only once the file exists, going ahead if the first stopped, and a resumed pass is gated like the fetch before it.
- **`had` drops the main output from the plan:** when that result is present, the task makes only the extras it asks for that the result lacks, delivered beside the result's files and recorded with it; otherwise it makes none, each with the notice of an extra not made.
  Either way it ends done with a duplicate notice whose action is Download again.
  Why: an item kept on an unplugged drive ends as a duplicate instead of waiting for the drive, and no extra lands beside files the user deleted.
- **Duplicates is a choice:** skip what is present or offline (the shipped value), skip what was ever had, deleted included, or download again.
  A recorded result whose files weren't found isn't present, and the task downloads with a notice.
  Why: Arroxy never re-downloads behind the user's back nor refuses what the user asked for.
- **A result has a kind when it holds that kind's main output, made from exactly the parts it needs that the site still serves and the plan judging it keeps:** the picture and sound for video, the sound for audio only, the images for images, the documents for documents, every media part for as served, for subtitles the tracks its languages pick, and for a transcript its caption track.
  A task that takes a part of its one input, a section or some files, or whose plan picks a clip's stretch as its section, makes a part copy: it is never had, and `begin` never answers its task `had`.
  An action's task has only a copy the same action made ("An action on a finished download", below).
  A list is never had.
  A result is had too by a task that takes fewer sound tracks of the same languages, such as one of its two regions, though an action's copy isn't.
  An images-only task downloads a post's images again that an as-served result holds.
  Parts are what the item holds, never how its site packages them: each format says which parts it carries, a stream with both picture and sound carrying both, so a video is had alike whether it came as one stream, two, or over SABR.
  A task under Convert has a result only when its picture is in the codec Convert makes, as the result's recorded picture says: an earlier copy in another codec isn't had, so the task makes a converted result beside it, and its duplicates choice judges that one alone; a result made under Convert is had by any task of its kind, Convert or not.
  A frame-rate cap asks nothing of the result: a file above it stays had, and an edit of its download brings it down.
  An old Arroxy download's result names no parts, since old Arroxy never said which it took: it is had by its kind alone, a clip of it and subtitles, whose languages nobody recorded, aside.
  A list's completeness and a subscription's checks count each entry as `begin` would.
  Why: having is one comparison of what a result holds against what its plan kept, a transcript is never had through its audio, and Arroxy can't have what the site no longer serves; a converted copy sits beside the earlier one, so a subscription under a TV built-in costs disk and CPU for videos already had in another codec, which its duplicates choice and the subscription's rule still govern.
- **Arroxy records every result per item, and a new result never replaces an earlier one** (`library.ts`, "Arroxy records every result per item"), and Library's `state` says an item's state for a kind (`library.ts`, `state`).
  A result below its quality choice gets the notice of a choice the result couldn't honor.
- **Every subtitle track a download takes is kept as text too, a transcript, so one set of choices says what is fetched:** which languages, and where they go, as files, inside the video, or only in Transcripts (`extras.subtitleText`), which makes no file (`planner.ts`, `Plan.texts`; `media-transcript.ts`).
  With subtitles off, nothing is asked of the site and nothing is kept.
  Sound taken alone gives its text only, never a file or a track in it; a song gives none, since its words are its lyrics.
  Text nobody asked for by itself never makes a request: a video added again whose subtitle files are had is had, its text or none.
  Why: a second setting for text would need its own languages, its own pick of tracks and its own place on every surface, and would ask sites for captions with every download.
- **A transcript asked for as a file, as the kind or the extra, is made from the item's own captions in the spoken language, the uploader's before the site's automatic ones, and never from a machine translation** (`planner.ts`, `transcriptTrack`):
  where nothing says which track is in the spoken language, one is taken only when it is the item's one uploaded track, and the transcript records which; so does text alone in no named language, never a subtitle file, which can't say so.
  The track is fetched by the `subtitles` step, so a refused caption request never costs the media.
  Why: an item's English track on YouTube is often a machine translation, and the requests the site limits are those.
- **Library keeps every transcript Arroxy makes, one row per transcript, indexed whole** (`transcripts.ts`, "Library keeps every transcript Arroxy makes"):
  one module turns text into what is indexed, a user's words into a query and the index's marks into hits; nothing else writes a `MATCH` or chooses a hit.
  A search looks in every one a result keeps and in what its site says of it, its description, kept as its download is delivered.
  It answers results, each with the hits the core chose, from its current transcript or the next that says the words, and the words of its description, a page's all found in one read of the index; reading answers passages, the paragraphs every client breaks a transcript into the same way (`media-transcript.ts`).
  A search of items answers each thing once, naming every file of it that says the words, a download or a found file, the one that says them most first (`library.ts`, `itemsSaid`): the Transcripts page finds things, as the Library does.
  Why: rows per cue lose phrases across a cue break and answer a common word thirty times slower, measured, and user words are never query syntax.
  A read for each result goes through every place a common word is said again, which took a search of 5,000 most of a minute.
- **A transcript is kept whole on its item's own clock, and placed on its file's as it is read** (`library.ts`, `stretchesOf`; `media-transcript.ts`, `placedLines`):
  what the file doesn't hold, a part not taken or a stretch cut out, is left out, and the times after it move, the same for passages, hits and a saved file.
  A copy records the stretches it holds through every file it was made from; where nobody knows them, it is offered no transcript, which never reads as the whole.
  Why: a file cut again later needs its text neither fetched nor made anew, and times that follow the site's video on a cut file are wrong.
- **A kept transcript is saved as a file beside its result's own on request, from the kept lines and asking no site** (`library.ts`, `saveBeside`):
  the file is recorded with the result, so it goes with it, and the same text is written once however often it is asked.
  A file of the user's by that name is left alone, and the new one takes the next free number.
- **No transcript is an outcome recorded on the result, never an error:**
  a site with no captions, none in the spoken language, or captions it didn't send leave a reason and its time, which a person or a later check can ask again.
  Why: most sites serve no captions, a fresh upload's automatic captions come hours later, and a refused caption request must never cost the download.
- **Subtitles or a transcript for a finished download are got by its result's own work, which is no download** (`tasks.ts`, "A result's own task"):
  no list, count or figure of downloads has it, the queue's record says how many go on (`gettingText`), and its result says how one goes and what it came to.
  It asks the site for the subtitles alone, keeps their text as any download does, and puts files of them beside the result's.
  Where nothing is picked it does as the profile of its download and your defaults say, read at the press; where those have subtitles off, they come as files.
  The download's own choices stay as they were, and its result alone records what it has now.
  Asked for a set of downloads, however few, it is an add with a task for each finished video among them, one add for all that share a profile and a library type, so that beside a paste it takes a turn or a few, not one for each video.
  The queue's pause holds it, a site's limits make it wait instead of ending it, and its Stop ends it all: unlike one video's, it may take hours, and the queue tells of it all that time.
  A press while one goes on joins it.
  Once it ends, the queue's notice `subtitles_incomplete` says how many videos lack some, until it is dismissed or another begins; their results (`textMissing`) say why, and Try again asks for those alone, each with the choices given at its press.
  Asked for inside the file, that same work first makes the file again from itself with the tracks it lacks, as an action's remake does, changing nothing else, and then puts the files beside it where both were asked, all from one fetch (`startInside`).
  Only the person's own word at the press does so, never a profile or your defaults that put subtitles inside: those say how a download comes, and a finished file goes to the trash for it, so a call that must not delete is refused (`deletes.ts`).
  A file that can't be made again, as one another program changed or one Arroxy never read whole, stays as it is, which its result says, and the rest that was asked goes on.
  The tracks put in count as the file's own from then on: a later edit of the download's languages takes none of them out.
  Why: a done download that went back to work would read as downloaded again and stand in no finished list meanwhile, and off says what a download brings along, never that someone who asks for subtitles wants none.
- Arroxy never touches a result's file after delivering it unless the user asks (`library.ts`, "Arroxy never touches a result's file").
- **Library stores each recorded file's last check, which records read, and checks refresh it, never a timer** (`library.ts`, `check`):
  every check writes what it found, so a record and an act never disagree, and an act on a file checks it first.
  Checks run over every recorded file at the start, over a volume's files when it mounts, over a result's files when a client reads its record and they were last checked over a minute ago, before every act on a file, and over the files at or under a path a folder watch tells of.
  A list's `.m3u`, written anew after each of the list's videos, asks each folder once what it holds and checks only the files whose record says otherwise (`playlistLooks`): a look at every file would take a list of thousands most of a minute while others download.
  A file at its recorded path is seen whatever its size; whether it changed is rework's and Remove's rule.
  A path two results record, as once a file deleted outside Arroxy left its name to a later download, is one result's alone (`ownerAt`): the one's whose size and time the file there has, else whose contents, else the one's whose file Arroxy put there last; the others' read not found and are searched for elsewhere.
  A changed file at a result's path, with the size and time or the contents another result has on record at any other place, is that one's, as after a move from another drive (`recordedElsewhere`); one that may have the first's own contents, as of a video downloaded twice, is told by the time alone, once its own place is empty, and a hard link to a file still at its own place stays the first's.
  Two spellings a drive takes for one, as in another case, are one path only when Arroxy puts a file there.
  Else removing the older result would trash the newer one's file, and an item would count as had on another item's.
  Offline is read live from Host's mount table.
  Why: a stat per file per read can't page or count a large library and wakes a network drive's disks, while a timer finds nothing an event wouldn't.
- **A missing media file is searched for in the look-in folders, never onto a file another result records or a delivery is placing, and relocated when it is the same file; a name alone is only a candidate** (`library.ts`, `search` and `locate`):
  the look-in folders are every folder choice a result was delivered under, each list's folders, and each folder the user added or pointed Find it at, the last kept in the setting `library.look_in` as given and resolved as a folder choice is; the rest are learned from the results and lists, never stored;
  the home folder and a drive's root are left out where only a file of old Arroxy's with no task is in them.
  Library's search fiber, apart from its checks, searches when a check finds a media file newly missing, at the start for every one not found on a mounted volume, and after a mount change or a watch's event; Find it searches at once.
  A search reads an index of every file under the look-in folders by size, file ID and name, kept in memory while the core runs: each folder is walked, names and one stat per file, hidden folders, the trash and macOS's Library passed over, once per start or mount, and a watch's event walks only the path it names, none in a folder passed over.
  Where no watch covers a folder, a file gone missing since it was read has a look read the names there again, and the stats new names need; then none looks for ten times as long as that took, 10 s at least, and what goes missing meanwhile waits for the next.
  Until its look only a file's own ID finds it, since what the index holds else may be a copy.
  A look reads a network share for that share's own files alone, so a file deleted on another drive never wakes a NAS; a drive that stops answering is passed over, and its files are looked for again as it answers.
  Find it reads the names so too, shares included, and walks every folder again only when they don't find the file.
  Why names alone: over a share a stat costs up to five round trips, so a second walk of 5,000 files takes minutes, and their names a moment.
  A search in the background gives way to Find it and starts again after it.
  A file the index holds is read again before it is taken, so one moved away since, with another saved at its path, is never taken for it.
  The file ID within its volume, confirmed by the same size and modified time, relocates a file with no read;
  else its hash decides, and another hash relocates it as changed, a retag then a move, only for a file of its extension made no later than Arroxy last saw it, since the OS gives a deleted file's ID to new files, and never one whose contents are on record for another;
  on a network share such a file is only a candidate, since a server gives numbers out again and a file moved there keeps the time it was made: a wrong file would go to the trash with its result, which is worse than one no longer followed.
  While the file its ID names is seen but can't be read, as when another app holds it, that file is a candidate and no copy is taken in its place, not by Find it either, unless it was made after Arroxy last saw the missing one.
  Otherwise the same size and hash relocate it, the copy nearest its old place first.
  Otherwise the item a file's tags name relocates it as changed, a retag then a move, the nearest first: Arroxy's key for the item, which tagging writes only where tags are embedded, and not in MP4 or M4A, where a tag of Arroxy's own would cost a copy of the file;
  else the item's link there as the site's rules key it, so files tagged before the key existed, and every MP4, are known too.
  Only files of its kind modified since Arroxy last saw it have their tags read, by Media, which the daemon hands Library as `LibraryHost.keyOf`, so Library depends on no Media.
  No file under 1 KiB is matched.
  A file the user points at is relocated to as it is when its hash is the delivered one, else as changed, said to hold the item's key when its tags name the item, also over a file Arroxy relocated, so a wrong relocation is undone;
  then every other result's missing media file under the same old folder is tried at the same place under the new one, by the search fiber once the pick is written, so the answer never waits on it, and for an old download never seen here the old folder is the outermost from which both paths are the same, up to the drive itself;
  the ask is recorded until the pass ends, so a core that quits meanwhile does it at its next start.
  A relocation moves the file's record to its new volume and path with its size and time, keeps its delivered hash as its identity, takes the extras that kept their names beside it, moves its result's stem, and writes its lists' `.m3u` again; rework refuses a file relocated as changed.
  The write itself is refused while another result that wasn't removed records the place or the file, a delivery is placing one there, or the result is being reworked.
  A file whose ID two results record is the one's it still matches by size and time, while the other's isn't found or is recorded at that very place, or the one's whose contents it has, while the other's had others and isn't found (`library.ts`, `recordedNow`);
  so a file the user gave the name of one they deleted, or numbered anew, goes to the result whose file it is, and the other loses the place.
  A result that lost its place keeps no file from it.
  A volume that stops answering leaves what wasn't found unknown, never not there.
  So does an error that says nothing of what is there, as a dropped share gives (`files.ts`, `saysNothing`): while a missing file's own drive gives either, only its file ID finds it, never a copy elsewhere, unless a person asks with Find it (`library.ts`, `besideSilence`).
  Why: users' apps move and retag files, a content hash finds any moved file of any kind, two items can share a title, and Download again makes a second copy with the same hash, which removing one result would then trash.
- **A folder watch is a hint, never the truth** (`host.ts`, `watchFolders`): on macOS alone, Host watches the look-in folders and those tasks begin in, on local volumes only; an event that names no file, or a watch that fails, tells the whole folder changed, and a watch that fails or can't start leaves its folder to the other checks until Library watches again, at the next mount change.
  Linux has no watch, since an error in Node's watch of a tree there can end the process; nor has Windows, since its watch holds the folder open, which stops the user renaming a folder above it.
  Why: no OS reports changes made while Arroxy wasn't running, or on a share from another machine, and macOS can drop events without a sign, so only the checks can say what's there.
- **An action on a finished download is an add whose input is a result, which the core sorts by what it does to the user's file:**
  when every choice that changes it only changes packaging, carrying each picture and sound stream over whole (container, embeds, tags, chapters, cover shape, SponsorBlock, loudness as tags), it remakes the result's file in place;
  when any choice cuts, drops or re-encodes a stream (a section, audio only, Convert, loudness that rewrites the sound), it makes a new result beside it.
  Which choices are packaging is declared once, in `kindUses.ts` beside each choice's line.
  The sort reads the plan the add's choices resolve to over the result's own record, layers included, and is fixed when the add is made: anything the plan does that cuts, drops or re-encodes a stream makes a copy, so a profile that converts never makes a remake that re-encodes, and only the add's own packaging choices ever start a remake.
  It works on the file as it is: on the parts read from it, never on one the site offered and the file lacks, such as the sound of a silent clip (`library.ts`, `inFile`), and a kind from a profile or the defaults that the file can't give only steers, so a video profile cuts a song as a song.
  Its plan leaves out what only picks among what a site serves, such as a resolution, since nothing changes the file to match it.
  It keeps every sound track the file holds, whatever the profile or the defaults take, unless its own choices pick some: those layers chose what to download, and a track left out unseen is lost with the original.
  A type that holds one track, such as MP3, takes the one Automatic would, as Automatic's own type of the tracks that come in it, and the plan and the task say which it leaves out.
  A file may hold more sound tracks than its site told of, as one behind a direct link does: the download's pass then picks among the file's own by the Sound tracks choice and says which it leaves out (`media.ts`, `PassInput.soundTracks`).
  Every later pass over the result keeps them, though its record names one: a copy says what its type can't hold, and a remake into such a type makes nothing, since the file it would replace goes to the trash.
  The result itself stays recorded as what it was made for, which having compares with what the site offers.
  A video or sound file no pass made, delivered as it was fetched because it lacks such a part, is only ever copied, never remade in place: what else it holds, such as another sound track, is on no record, and the old file would go to the trash with it.
  Its task reads no site: the probe checks the result's file through Library and makes the offer from what Library records, so a copy fetches nothing from a site and its file is the source's, read where it is now and checked again before the pass.
  A copy takes the source's library type, the folder its file is in, and its file's stem as it is now (a trim's range after it), unless the add sets the type or the folder; a file not found fails the task `source_not_found` at once, and one on a drive not mounted holds it on the folder.
  A copy records the results it was made from, the choices it set and what its file holds as those resolved, layers included (`planner.ts`, `CopyFile`).
  A remake in place rewrites that, and one that encodes or cuts a stream of the copy leaves it no action's copy.
  A copy counts toward having its item for downloads, lists and subscriptions as any result does, and removing it never touches its source, nor removing the source its copies.
  An action has its copy already, or waits for one being made, only when, as far as its plan tells, it would make the same file again, whatever its folder or name, its duplicates choice judging that copy alone.
  It may be a copy of the same result, or of one that both go back to through copies of copies, where it is no more copies away and none of them was encoded poorer than the new one's; what each step changed counts (`planner.ts`, `copyThrough`), so evening the H.264 copy of an evened AV1 video makes another file.
  Nothing goes back past a file that was cut or had a stream encoded again in place, or a copy 1.1.0 or older made.
  Evening the loudness of an action's copy that is evened already changes nothing: sent over every finished file again, the action would otherwise make one more file of each copy at every round, as two actions sent in turn would of each other's copies; only an action that itself sets duplicates to `again` makes one, and never of a file no evening reaches.
  An action that changes the type, tags or loudness tags of another's copies in place, or cuts them, still has them made again, since they are no longer the copy that one makes.
  A copy 1.1.0 or older made recorded only the choices set: it is judged by those over the layers as they are now, but as the type its file is, and as made from its source as it is now.
  Why: having a video's sound says nothing of its format, so an MP3 must not turn away the Opus asked for next, while the same action sent again over many files makes only the copies missing, those of an older release included.
  One call keeps the sort out of every client, an agent's additive tool is never made to remake a file, and having can't sort them, since it ignores the container and SponsorBlock on purpose.
- **Getting a finished download's transcript belongs to its result, never to a download:**
  the action writes `transcript: get` on the result, whose record alone says that one goes on, what it waits for, and how it ended: the text, or why there is none and since when, which every end writes but a person's own stop, a failure's too.
  Inside, a task of the item's link makes it, asking the site for the captions in the language spoken alone and nothing of a profile or the defaults (`tasks.ts`, `getTranscript`; `kindUses.ts`, `textOnly`).
  The result it works for is noted on it (`of_result`), and it is no download: no list, count, section, figure, sign-in notice, Reset or act on a set takes it, and neither the queue's pause nor its start time holds it, while a site's limits do, as any request's.
  What only a person can lift, or what may take hours, such as a sign-in or a site's limit for the day, ends it instead, with that as why, since no list would show it waiting; asking again is one press.
  It takes slots and a site's limits as downloads do, so the queue's record says it as one figure, never as rows: `gettingText`, how many go on, how many were asked for together and are done, since when, and what the first in line waits for while none runs.
  Its `of` finds their results, one `stop_text` ends them all, and a stop names them among what it interrupts.
  Its work folder is in Arroxy's data folder, so the video's own folder may be read-only, or its drive away.
  One goes on at a time for a result, so a second call joins it.
  It goes with its add once it ends, and a start goes on with one a stop left, unless its result was removed.
  Why: it changes no file and takes seconds, so a row would only be cleared away; but a request to a site needs the limits, the waits, the stop and the going on after a restart that tasks have.
- **Results are browsed by their library type's levels, one level a call, as its folders are** (`shipped.ts`, `groupLevelsOf`; `library.ts`, `groupResults`):
  `find` counting results by `levels` answers one group per value of the first level of each type that the set's own `where` has not fixed, each group's ref that `where` narrowed to the group, so it finds exactly its results and the next call goes one level down.
  Music is artist, then album; Shows show, then season, else the year it first aired; Channels by uploader, Podcasts by show, Courses by show, else uploader, Manga and Books by show, else title, Pictures by uploader, and General by site; Films have no level and are listed directly.
  A result missing a level's value is a group of its own, with a null value that a client words as "Unknown artist", and its ref names the field as null (`where.catalog`).
  A value that came from the second field of a level is a group apart from the same value from the first, a season 2019 beside the year 2019.
  Values group exactly as stored, never case-folded, and groups are newest first by their newest result.
  Why: a group's ref must find exactly the results it counted, whoever reads it, so no client maps a level to catalog fields itself.
- **The Library shows each thing it has files of once: by itself, or inside the lists that hold it** (`standing.ts` has the rules, `shown.ts` keeps what they answer, `library-page.ts` reads pages of it).
  A list holds what its adds kept, whatever its site lists now, and a hold ends only with the list's trash, never with a task's or an add's removal.
  A search holds nothing: what it found is the person's own, in the Library by itself, as if they had added its link.
  A thing stands by itself when no list in the Library holds it, so a video got alone and later in a playlist is inside the playlist, and stands again once the playlist is gone.
  Where each item shows, its newest file, its count and its chip are stored with it, worked out again in the transaction of each write that moves them, so a page is read by index however large the library is.
  Only a list's newest file, count and chip wait until somebody reads them, marked `due` meanwhile, since each count reads all that a list holds: so neither a download nor a removal costs more in a list of thousands, and a core that shows no Library counts one only as it starts.
  Why: worked out on each read they would cost a walk over every list, and folded in a client, two clients would disagree.
- **Library records how each thing came: the person's own (they added it, acted on its file or downloaded it again), only through a list, or unknown.**
  An action on a file makes its thing the person's own when it makes another file, or when a choice or profile set on that finished thing itself asks for its file to be made otherwise (`tasks.ts`, `ownIfRemade`); one that does neither only finishes what was asked before, or follows its playlist, so doing it to a whole playlist doesn't keep each video from the playlist's trash.
  Each download says who it is for as it passes `begin` (`Making.by`), and Tasks says it for a link left out, or giving way, because another task already makes its item.
  What was recorded before this was kept, or came from an earlier Arroxy, is unknown, and unknown never reads as "only through a list".
  Why: a list's trash may take only what the list alone brought, and nothing else tells that apart once tasks and adds are removed.
- **Take out hides a thing and keeps its files; only Move to trash removes them.**
  The mark is the person's alone: Put back lifts it, and so does their own add or Download again asked for after it, never a list's download or a subscription's check, so listing a playlist again doesn't undo it.
  Having, `.m3u` files, following and Find it ignore it.
  What was taken out of a list is no more of that list for its counts and its texts, which leave it out on every surface, whether the list is named among things (`ItemWhere.list`) or among downloads; taking out the list itself changes nothing in what it holds (`shown.ts`, `heldBy`).
  Why: a translation can cost money, and a press on a list must do as many as its button says and the person sees.
- **Moving a list to the trash takes what only that list brought, and asks first** (`library-trash.ts`):
  what the person also got by itself, took out by itself, has through another list or is still downloading stays, and what is of unknown origin stays unless they say it goes too.
  A dry run of `remove` on the item answers the question and what it listed; the call that sends that back removes nothing else, and each result is judged again under its lock just before its files go.
  A thing with a file its drive's trash won't take stays, named with why, and the question and the report offer `delete_for_good` for those very files, as removing a result does; one changed since Arroxy made it stays all the same, and so does one not found whose folder isn't there either, since Arroxy may only be unable to look there.
  A list's own cover and `.m3u` go once it holds nothing, by the same rule: where the trash won't take them, the question and the report name them, and they go for good only on that yes and only as Arroxy wrote them.
  A question is kept in memory, so after a restart it is asked again (`asks_first`).
  Trashing a list cut short leaves the list with what wasn't reached, and trashing it again finishes; the holds and marks it left without a reason end at once, or at the next start after a crash.
  A file that two results record goes with the last of them, so it stays when that one does.
  With the area `library` on, results can't be removed by the list that holds them (`where.list`), since that would take what the person got by itself too.
- **A person's own folder shows in the Library, and only the person changes it** (`own-folders.ts`): a file found in it is a record of its own, never a result.
  Arroxy checks, searches for, remakes and trashes results by itself, and an exception to each of those, forgotten once, would touch a person's file; a separate record can't be reached by them.
  What gives a thing files, for how it shows, is asked of the view `library_has`, results and found files alike; what a trash may take is asked of results alone.
  In such a folder the search for moved downloads follows only the missing file itself, known by its ID on the volume, never a copy with the same contents or tags, which a trash would then take; a copy becomes the result's only when the person picks it in Find it.
- **Arroxy looks through an own folder only when the person adds it or presses Sync,** in steps, each its own transaction, so a restart goes on where it was and others are answered between.
  A record goes with its file, by its ID on the drive, also where another file took its name: a recording renamed before a new one is saved under the old name keeps its texts.
  Where its own file was found nowhere, a record with texts made here or a chat takes what lies at its path only if that is the same recording (Texts and answers). Else it stays, as not found, by what its own file was, and the file there gets a record of its own.
  A later sync or opening gives it back to its file where that turns up with its ID on the drive, in any folder and with new tags too, or under the path it was last at, as from a backup, in letters of either case: each time only with the same size and time, or as the same recording, since a drive gives the ID of a file that is gone to another one.
  So is found the record of a file a person opened, or whose text is still being made, though it has no words yet: files that are renumbered and given new tags at once each go on as themselves.
  A copy under another name has neither ID nor path, so its record stays not found.
  Ruled out: letting the words go once a sync doesn't find their file, since it may lie in another folder, on another drive or in a part that couldn't be read.
  Nothing it couldn't see counts as gone: not a part it couldn't read, not a drive mounted inside, nothing at all once the folder or its drive is away.
  Why: a folder may hold tens of thousands of files on a disk that sleeps, and a list that empties itself as a drive is unplugged loses the person's trust.
- **A folder of the person's own is a course by the numbers in its names, or by the person's word, which stands over them** (`folder-courses.ts`).
  A course is a list as a show is, and each folder right in it a list it holds, as a season is, so what plays next, marks and progress know nothing of folders.
  It is worked out again from the paths a sync found, never from the disk, and keeps its list while its folder is renamed, known by the files it held.
  Nothing of it is ever missing or goes to the trash: what goes is the list, and its files show one by one again.
  Why: people number a course's files and folders, and one they must name one by one is one they don't name.
  Ruled out: a question for each folder before it shows, which leaves the files loose until someone answers; a kind of list of its own, which every rule for shows would have to learn.
- **The documents beside a course's lessons, such as PDFs, show with the lesson, section or course their names say** (`beside-files.ts`), and are no things of the Library.
  A sync keeps their paths alone, in a table of their own, so none is counted, searched, marked played or offered as what plays next.
  Which goes with what is worked out as a record is read, never stored, so a file renamed or a folder made a course needs no second Sync for it.
  Its cost is a look at the whole folder for each record, so a list's rows come without them.
- **A PDF is read in the window, drawn by pdf.js, as a file from a stranger** (`packages/renderer/src/screens/library/pdf/engine.ts`).
  The window asks for the parts of the pages in view alone, a few at a time, by an address as `play`'s, so a scan of hundreds of megabytes opens at once and a video beside it goes on.
  No script in it runs, its forms can't be filled in or sent, its links open web pages alone, and what pdf.js needs comes from the app's own build, so reading one tells no one.
  Ruled out: Chromium's own viewer, whose page, zoom and search the window can't reach, so none goes on where it was left; and reading the whole file first.
- **An agent takes a folder out only on the person's yes,** though no file goes: the adapter asks in the host's form and drops a yes the agent wrote, and tells an agent whose host shows no form to ask (`packages/mcp/src/ownFolders.ts`).
- **A found file names its thing by the link in its tags, as Arroxy and yt-dlp write it, so a video had both ways shows once;** without one it is a thing by itself, by its name, gone with its last file.
  A link in a comment alone counts only for a site Arroxy knows, since a song's comment often names its label's site, which would make one thing of a whole folder.
- **A person's own file shows a frame of its video, or the cover inside its song, made when a client asks for the picture** (`own-pictures.ts`), never as a folder is synced, which would take far longer for pictures no one may look at.
  Where a site's item has its own files, the site's picture comes first.
  A picture is kept beside sites' (`picture-cache.ts`), within the one budget, by the version of the file the last look at it noted, so one that is kept wakes no drive; it goes with the file's record.
  Each drive has its own few turns, and FFmpeg starts only once the drive answered: one that sleeps or hangs keeps only its own files' pictures waiting, and a client that no longer shows a picture ends its ask.
- **A found file counts as had, by its kind alone, as an old Arroxy download's result does:** `begin` looks first whether that one file is still there, and the task ends with a notice that names it.
  One that holds less than half of the item doesn't count, since a clip's tags name the whole video (`library.ts`, `heldWhole`).
  A drive that is away leaves the last sync's word.
  No extra is made, since Arroxy puts nothing in a person's folder.
  Why: whoever deleted the file must get the video, and whoever has it on a shelf must not get it twice.
- **What a found file says is read from its own subtitles behind the syncs, one file at a time,** those beside it, else one inside it.
  Those inside a large file take a read of all of it, minutes over a network, so a Sync waits for none of them; Stop and Take out end the read of that folder's files, and those on a drive that is away are read once it is back.
  Its lines are on the file's own clock, where a download's are on its item's, which a cut moves (`transcripts.ts`, `Held`).
  One index holds what downloads and found files say, by the owner of each transcript, so one search ranks both; two indexes would rank each by its own words alone.
- **`where.list` finds the results of the items the named lists hold, nested lists included,** one rule that Entries resolves (`entries.ts`, `heldBy`) and the daemon hands Library, which sits below the walks that know which lists a list holds.
- **A remake makes the new file from the file itself, asks no site, and sends the old file to the OS trash once the new one is delivered:**
  it fails `source_not_found` when the file isn't found or its result was removed, `result_split` for a result split into chapters, and `source_changed` for a file the user changed since Arroxy delivered it, or a rework that ended first, which Arroxy never rewrites.
  Where the trash refuses the old file or takes none from its folder, or the drive fails as the new file gets its name, the old file stays beside the new one under a free name, with a notice, and is never deleted for good.
  It is a task of its own: it fails or is cancelled like any, leaves the old file in place, and a Retry remakes it again.
  Its sort is fixed when its add is made: until it is done, every choice outside packaging, and the folder, is `fixed: outcome`, and an edit of the task or of its add that would change one, or set loudness to rewrite the sound, has its choices refused whole as `outcome_fixed`, so a remake never becomes a cut of the file; another action makes that.
  What needs a fetch from the site (subtitles, a thumbnail, segments) isn't made by a remake.
  Why: Arroxy never rewrites a file the user changed nor loses one they kept.
- **Rework remakes a delivered output from the result's own file, downloading nothing it has:** `{retry, rework: [outputs]}`, a new epoch that moves no pin, whose plan is the result's recorded embedding and cut state plus what the task's container, embedding and SponsorBlock choices now change, fetching only what that needs, such as segments or subtitles.
  Subtitles are fetched only in a language the file holds none in, and only by an edit about them or one that changes nothing else, so a new container never waits for the site; they are cut to the stretches of the item the file holds.
  A language an edit changes for others goes from the file only once one of those came: where none could be had, the file keeps it, and the change stays offered.
  It works beside the file where it is now, its new files taking that file's stem, and is refused, with Download again, when the file is not found, its result deleted or its hash changed since the rework was sent, by the user or by a remake that ended first, as is a cut of a result already cut, or a result another task made; Library puts the remade file in place (`library.ts`, `replace`).
  A rework that fails leaves its task done, with a notice; one cancelled leaves it done, its want go again.
  The old file of a container change goes to the OS's trash, or stays beside the new one with a notice when the trash refuses it or the drive fails as the new file gets its name.
  It serves Embed now, Cut again and an edit to a done task's container, embedding, subtitle languages or SponsorBlock, whose report offers it and never runs it.
  As long as such a task's own choices differ from those its file was made with, which Library keeps with the result (`made`), its record and a set's actions offer it too, so a client that missed the report still can (`tasks.ts`, `remakeAsked`): never by what the file lacks, which a site or a container may never give.
  Where the file can't be remade, the report skips `rework_refused` with the choices stored, and the record's Rework carries that skip (`refused`).
  Why: subtitles that came late or segments SponsorBlock learned later never cost a second download, and Arroxy never rewrites a file the user changed.
- **Library owns every file name:** the planner renders the names choice into fields, and one Library function makes them safe on every OS and fits them to the volume's limits, for `plan`, `begin`, later edits and delivery (`names.ts`, "Library's file names").
  An id stays whole while the other fields can give enough, and is cut last, to its start and a hash of the whole id: some sites, such as Wikimedia Commons, give a video its long file name as its id, which beside the title passes what a file name holds.
  `begin` fails `path_too_long` before any fetch when even the shortest name can't fit, and a names change that can't fit a task's fixed folder, through its add, Use current or a profile switch, leaves that task its old names, held as a started value until a restart, while a direct edit of that task's names is refused, both with the same code.
  Names apply at delivery: one stem per result, fixed when the main output is first delivered, which every later output of that result takes.
  A file name typed for one download (`fileName`) takes the place of what the pattern gives after its last `/`, so it stays in the pattern's folders; it takes no part's range and no version's label, and is cleaned, shortened and numbered as any name.
  A list's files never take it, no profile or default holds it, and an add of several links is refused with it.
  `plan` forecasts whether the name is taken, looking only at the paths it would use, never at the folder's listing, which on a slow drive could mark the drive offline; delivery decides.
  Why: a finished download never fails on its name, a name can change during the download, and a subtitle or NFO made later pairs with its video.
  Ruled out: leaving a long id out, since videos with one title would then be told apart only by the order they came in; and cutting it without the hash, since such ids often differ only at their end.
- **A result split into chapters is one result whose media files are its chapters' files,** made by a step after the pass from its file, one copy of a stretch each, cut as the cut choice says, and named `NN - title` in a folder named after the result's stem, which no other item's files may share; the whole file, when kept, and every extra keep the stem's own names beside that folder.
  Its state is its chapters' files' alone, since the whole file is a copy, and having ignores splitting, which is packaging like the container.
  Rework of a split result is refused, with Download again.
  Why: a playlist's or a library's player finds each chapter as a track of its own, and a subscription under a split profile never downloads again what it had whole.
- **`gone` ends the task with the failure "removed at its site", whose action is Check again, a Retry under its own code, since a site may restore it,** and marks the item gone until a later task gets it; for one part, it is a notice.
  On a site where a private item can look missing, the task's own probe tries once signed in before it ends `gone` (`sites.ts`, "A private item reads anonymously").
  Why: a subscription decides each entry once, so a private video isn't retried at every check, while a restored channel is one Retry away, and its own code keeps any client from offering it as a fix that should work.
- Removing a result keeps its record as deleted (`library.ts`, "Removes a result"); an extra that arrives for a removed result isn't made.
  Its files go to the OS's trash, and one the trash won't take, as where it takes none from its folder (`host.ts`, `trashWont`), is deleted only on a person's yes to that very file, asked with the reason.
  The removal leaves that result whole and offers `delete_for_good`, the same removal with those files' paths as `forGood`, which each client asks about first; the CLI's `--yes` isn't that yes, and an MCP host that shows forms asks the person itself.
  Why: a removal is asked for as a move to the trash, which a person can undo, and only once it is tried is it known where it can't be; a drive's bin is too slow to ask for every record.
  A file at its path that is, or may be, another result's by now stays, as when a file deleted outside Arroxy was downloaded again to its name (`library.ts`, `othersFiles`).

- **A person may follow a list's item record (`followingSince`);** Library creates the record of a list they follow from the Follow's link and title when no task found it, and Subscriptions join the same list by its key.
  The mark is on the record, keyed by the site's id (`docs/adr/0010-items-keyed-by-site-id.md`), so a renamed channel stays followed, and `find` of items with `following` is the Following list.
  Why: a follow is a mark on a list Arroxy knows, kept as long as that list's record; Settings would keep a second copy of each list's key and name.

- **A song's lyrics are looked up only for a person who turned Lyrics on or asked for that song's, and Arroxy keeps none of its own:** the request carries the song's title, artist and length and nothing else (`lyrics.ts`), and the words go into the song's tags and a file beside it.
  The library records only how the look-up ended, so a song's words are read from its file (`get` on the `lyrics` ref), and no log or report holds them; what a site itself sends of its song stays with its download, as all it says of an item does.
  A song whose own site serves its words (`Offer.lyrics`, as NetEase Cloud Music does) has those, fetched as its subtitles would be, and lrclib.net isn't asked, even when they don't come: nobody else need learn of the song. Only Get lyrics, which names lrclib.net, asks there, and it isn't offered on a song that has its site's words, since its answer would take their place.
  A song with words of its own, from its site's file, isn't looked up, nor is one another download looked up before with an answer (`library.ts`, `lyricsKnown`), and a podcast never is.
  The signed list can stop every look-up (`sites.ts`, `lyricsRefused`), which also takes Get lyrics off every song.
  Why: what a person listens to leaves the computer only by their own choice, the words belong to those who wrote them, and the site that gives them is run by others, who may ask Arroxy to stop.
  Ruled out: searching by words when the exact song isn't found, which brings another song's; and scraping a lyrics site.

## Texts and answers

What Arroxy makes of what a video says: a transcript from its sound, a translation, and an AI's answers about it. A release leaves all of it out until the areas `speech`, `translate` and `ask` are turned on (`areas.ts`, `areasOff`).

- **A text Arroxy makes is one more transcript in the Library,** source `speech` or `translated`, so search, reading, placing on a cut file and saving take it as any other. An answer is not what the video says, so it is no transcript and no search finds it.
  Ruled out: a store of its own, whose index would rank apart from the one that exists.
- **A text, a chat and a place in a video belong to one file,** a result or a found file, and go with it.
  A found file changed in its place keeps its texts while it is the same recording: its sound's checksum is the one noted, or, as where it was encoded again or lost a sound track, it is as long as it was, to half a second (`own-folders.ts`, `compared`). A trimmed one is another, and so is one whose length nobody knows.
  Another recording never shows them, and they aren't dropped for it either: they may have cost money, so they stay with the record of the file they are of, which is not found, until the person forgets that.
- **A translation has its original's lines and times, line for line,** and outlives it: it may have cost money, so only the person or its file's end takes it. Once the original is gone, or another text is the file's current one, it reads alone, and counts as there: asking for its language shows it, and only an explicit `again` has the current text translated in its place.
  A new translation of the same text keeps the old one's line wherever the new translator gave none.
- **A translation's lines are kept as they come** (`texts/translate.ts`), with the text they are of and apart for each translator, so a Stop, a restart or a service's limit loses none and none is paid for twice; clients see it once every line had its turn.
  A line that couldn't be translated stays empty, never filled with the original, and every client says so; asked for again, those lines alone are done.
- **An AI that translates is given the transcript's lines and nothing else,** a few dozen at a time, numbered: what it answers counts by those numbers, so a line it leaves out moves no other.
- **What a video says goes only to the AI the person was told of, and at a cost only where they were told of one.**
  Every write that has an AI of theirs get words, a translation or an ask, names who the person was told of and whether they were told that it can cost money (contract, `AiTold`); so does a yes to a size.
  Where either isn't so any more, the core sends nothing and answers with the question anew (`texts_unconfirmed`, `ask_unconfirmed`), which the client shows.
  A write that says nothing of it told of no cost, so an AI that can cost money is asked about first, for one text alone too; many texts at a cost, and Try again, ask anyway.
  An AI that can't be seen yet is taken to cost only where its kind says so, and is asked under what the person was told: if it turns out to cost more, nothing is sent.
  A client names what its screen or its line said, never what it has read since.
  Why: between what a person reads and their press another client may pick another AI, or a free one may get a key; only the core sees both.
- **A translation goes on with who was named as it was asked for** (`Work.agreed`), after a restart too: a later pick of another translator, or of another main model where that translates, is for what is asked from then on. Where the one named was removed or can't be reached, it ends and says so.
  It is asked under the terms of then (`Work.terms`): once its service is at another address, or can cost money and the person wasn't told so, all that still waits for it ends as `ai_changed`, for the person to ask anew; an answer asked for about a video fails as `changed`. `Ai.answer` looks last thing before it sends, so a list needs no look-up per text.
  Ruled out: moving on to the new pick what runs or waits, which sent words to an AI nobody had named for them.
- **Texts are made one at a time, in a line of their own beside downloads** (`texts/texts.ts`): they take no download's slot, and Pause downloads stops only what still has to ask a site. One asked for alone goes before those of many, once a piece that is paid for has ended, and asks its site even then.
  The queue's record tells of all of them; `find` of what a list holds, or of some of it, tells, stops, tries again and dismisses that alone.
  Why: hours of speech from a playlist must not hold up a download, or the video in front of the person.
- **The site's captions come first, then the sound.** Only a site that has none, or a file no site is known for, leads to the sound; a refusal, a limit or a sign-in doesn't, and the text stays unwritten with that reason.
  Why: captions a person wrote are better than speech heard, and a bot check must not start hours of work.
- **What can cost money never begins again by itself,** after a restart or a failure. A restart ends the translations whose person was told of a cost; the others go on, since they are only ever sent while they cost nothing.
  A piece whose AI couldn't be reached is sent once more after a pause, where nothing of it was answered and it is free or never left this computer; then every translation that waits for that AI ends.
  Why: a connection lost on the way may be paid for all the same, while a network gone for a moment must not end a list.
  A write that would do much asks first, and the yes repeats the size it was shown (contract, `TextsSize`).
  Trying again what ended without its text goes to whoever is picked now, so it asks first wherever that is an AI of the person's, for one translation and a free AI too, naming it.
  An AI agent's own yes is dropped where its host shows forms, in which the adapter asks the person; elsewhere the agent is told to ask, and only a yes to the size it was told counts (`packages/mcp/src/manyTexts.ts`).
- **Arroxy asks which language, and never takes its own for the person's.** Each one they pick for a translation, a summary or an explanation joins their list (`your_languages`), which every client offers first and they can change.
  The first of it is the one a write that names none gets. The language spoken is asked where the site doesn't say, with the guess marked as one, and joins nothing: a person may not read it.
- **A file a person opens by itself is a found file in no folder:** read, never changed, not shown in the Library and not had, so the same video still downloads.
- **A file on the disk is played to the window that has it open, and to nothing else** (`file-play.ts`): by an address only that session knows, for that one file as it was when it was opened, and only on the core's own computer. An AI agent, which has the file's path, gets none.
  Why: the address leads to a person's own files, so it must never outlive the window that needs it, nor give another file put in the same place.
- **A question before files go says which texts, summaries and chats go for good** (`RefReport.forgets`, which a dry run counts): the files may come back from the trash, and these can't.
  What goes along only on another yes, to deleting files for good or to taking things of unknown origin too, is counted apart and said with that yes.
  An AI agent's removal of a transcript, its forgetting of files not found and its taking off an opened file, where any text goes with them, ask the person in the host's form as a removal of files does (`packages/mcp/src/forgetting.ts`).
- **What answers is the person's own** (`ai.ts`): Arroxy never switches to another model by itself, sends a key to its service's address alone, and asks an agent program only with its tools proven off, since a video's words are a stranger's and could steer it. For the same reason an AI agent may not change a service or which one answers (`person_only`).
  A model is said to run on this computer only where it does: an app such as Ollama may be at another computer's address, or have a model run in its maker's cloud, which can cost money though the app is free.
- **An AI is asked about a video only by a person's press, beside where the words go and that it may cost, and each answer is paid for once** (`ask/ask.ts`): the same asked again while it is written joins it, from another device too; nothing asks again by itself, so a restart leaves an answer stopped with what was written; and a new summary takes the old one's place only once it is whole.
  Nor does an AI agent start a translation that an AI of the person's would make (`person_only`): what Arroxy's own translator makes on this computer it may ask for.
  The whole text and chat go each time. A text its model can't read whole is never cut: the answer fails as `too_long` and names a model of the person's that can read it.
- **What a video says reaches the AI as a stranger's words** (`ask/told.ts`), its title too, apart from what Arroxy tells it, and an answer, which may repeat them, is shown as words alone: no link, no picture, nothing that loads or acts. Only a time in it leads anywhere, to that moment of the video.
  An agent program gets them with nothing in them that it reads as a mention of a file, which it would add to the question by itself, with no tool (`packages/answers`).
- **An explanation of a word or a line is no turn of the chat** and lives in memory: it is read once, where it was asked. Once the person asks more about it, the AI is given it with that question and those after it, for as long as Arroxy runs: the word and its line as a stranger's words, what was said of them as a turn.
- **Arroxy only adds to a person's notes** (`notes.ts`), at the end of the one Markdown file each video has in the folder they picked.
  The file is opened so that the system itself puts each byte last, and is never cut, rewritten or moved, whatever fails.
  A note of its own is known by the property `arroxy` on its top, and looked for under the video's own name alone, so one the person renamed or moved is theirs.
  What a video says goes in as plain characters, an agent's words too, and only a person picks the folder.
  The file is the only home a note has: what a page shows of the person's notes is read from it each time, so what they change in their own app is what Arroxy shows, and nothing has to be kept in step.
  Only a picture that lies beside the note, and is a JPEG as Arroxy saves one, is served of what the file names.
  Nor does a note get a name that coding programs take their orders from, such as `CLAUDE.md`: it is the video's title and a word more.
  Why: the file is the person's, may be open in another app at the same moment, and holds a stranger's words, which note apps act on: they load a picture's address, and their add-ons run code.
  Ruled out: writing the note anew and putting it in the old one's place, which loses what another app wrote meanwhile; and cutting a half-written end off again, which could cut theirs.
- **An agent program starts apart from Host's spawner** (`packages/answers`), with the person's environment as their terminal has it, which finds it and its account, and ends as its input closes, so a core that crashed leaves none to reap.
  Only a core in the person's own home looks for one: a dev or test core would answer by their accounts.
- **A second account of an agent program is Arroxy's own** (`anotherAccount` in `packages/answers`): its sign-in lies in a folder of the data folder, and no variable that names an account of the person's goes with it.
  It is signed out and deleted with its record or by a reset.
  One that can't be, as on macOS once its program is gone, stops nothing else of either: both name it to the person, and each start tries it again.
  The program's own account is the person's outside Arroxy too, so only Sign out and Switch account touch it, and both say so first.
  A program that can't be signed in to by one press, such as OpenCode, gets no second one.
- **A request to a server on this computer or beside it goes by no proxy,** whatever the route: it may be plain http, and the proxy would read the key and the text.
  Over plain http to another computer, anyone on the way can read them too, and on another network they go to whatever answers at that address: the core says of which service that holds (`unencrypted`), and each client tells the person before a key is typed.
- **A module that owns a kind of record meets the front by one interface** (`owned.ts`): the front decodes, pages and reports, and the module knows none of that.

## Library types

- **A library type says what the user is building:** Channels, Music, Podcasts, Shows, Films, Courses, Manga and comics, Books and audiobooks, Pictures, Files, or General as the fallback.
  It ships as data, shipped values with its naming, numbering, packaging and grouping, steering kind, extras, names, folders, numbers, the list's own files, the tab filter and an audio file's cover shape (square for Music and Podcasts, as their players show a cover) where no layer above sets them.
  Why: music, shows and manga are built differently, and a podcast subscription whose library type the user set never fills with image posts.
- **When Automatic, the library type is the site rules' for the link, which `recognize` names, such as Music for YouTube Music, and otherwise the planner's pick from the offer's catalog fields,** such as Podcasts for an episode of a show with no picture, or General for an official music video; either is a shipped value every user layer beats.
  Tasks stores the pick once per top-level task, even while a set type beats it, keeps it through restarts and edits, so a type set and unset again gives the first pick back.
  Every entry takes it, and for a list Library already keeps, the pick is the type it was first delivered under.
  A search has no pick unless the site rules name one: each result picks its own, and the entries of a list it holds take that list's.
  At YouTube, a podcast's or an episode's page on YouTube Music and a channel's Podcasts tab are Podcasts, and so is a playlist that Library has seen in such a tab, or that a page of the site's has called a podcast since the core started, by the time its link is added or looked up;
  a link that names only the playlist keeps that from its add on, through a restart;
  any other playlist or video is typed as if there were no podcasts, since neither its link nor yt-dlp says it is one, and a title is no proof.
  Why: re-adding a channel builds the same library, a Retry for a failed thumbnail never turns a video into audio after an update changed the site rules, and Arroxy turns nothing away for a choice nobody made.
- **A link's own file, such as a disk image, an app or a PDF, is saved as it is, whatever the profile** (`planner.ts`, `layersForFile`).
  Its library type is Files, whose folder is the "Folder for files" in Settings, and it keeps its own name, never a pattern.
  A profile's and Your defaults' kind, library type, names and filters on parts don't act on it, nor does the folder of a profile whose kind is another's; the plan lists that kind as one that doesn't act, so a client can say the profile wasn't used.
  What the add or the task sets stands, and so does Your defaults' folder, under the one for files; Documents set there takes an archive too, as it did before other files had a kind of their own, so a script that asks for one goes on.
  What the file is comes from the ending of its name alone, in one function of the `engine` package (`files.ts`), which every downloader's offer goes by; an ending it doesn't know leaves the link what its downloader took it for.
  An entry of a list is judged as every entry is, its archive a document, as a post's attached one is.
  Why: a profile is made for media, and every new device starts on a video profile, so each file would stop at a question; and a video subscription never fills with attachments, while one for documents keeps its archives.
  Ruled out: a kind asked and answered per file; widening `documents` to every file, which would show an installer as a document everywhere.
- **A list's own files, such as a show's `tvshow.nfo` or an album's cover, are extras of the list's task** when the library type asks for them, made once its walk is complete, its walk standing in for a main output, and delivered into the folder Library keeps for the list's own level (see Lists), which the library type's naming gives the first time, such as `Artist/Album/`,
  and recorded like a result's files.
  Why: a media server finds them where it looks, and an offline folder never stops a subscription's checks.
- **The core serves completeness to every client,** and counts apart the entries gone at their site and those whose task was removed without a result.
  An add or a list is complete when every entry it kept has a result of the kind and parts its decision records that its add's duplicates choice counts as had, as `begin` skips it (present or offline;
  not found and deleted too when its duplicates choice skips what was ever had), or its item is gone at its site;
  an entry that leads to a list counts as that list's entries;
  completeness is worked out when asked.
  While a walk that is running or failed holds an entry it listed and its add hasn't decided, neither is complete, whatever the kept entries have:
  `undecided` counts those entries apart from `kept`, since an undecided entry has no kind yet.
  The entries a walk leaves when it ends done or cancelled, such as those past its How many, no longer count.
  Nor is either complete while a list its walk, running or failed, walks has more to list, since the entries of a page not listed yet are not rows to count: `listing` says so.
  Nor is either complete while a nested list its walk failed to list is still not walked: `notWalked` counts the entries that lead to those lists, and the `list_not_walked` notice on the list's task says why and offers Walk it again, which clears it;
  a nested list the site says is gone is not one, as a gone item isn't, nor is one another walk listed, nor one of a walk the user cancelled.
  A list's completeness is per kind its adds kept, and the undecided entries are in each;
  a list that has undecided entries or more to list and has kept none yet has one without a kind, so it says it isn't complete.
  Why: stored completeness would go stale, one private video never leaves a channel incomplete, and a list still being walked has entries nobody has judged.
- **Each level a library type names, its folders' and the item's file, is a choice of its own, `names.<level>`, listed in the contract,** so every client names it as any other choice and a library type names only listed levels.
  Renaming or removing a level needs a migration of the layers that store it: a stored value under a key the contract no longer lists still loads, but applies to nothing and no client shows it.
- **An entry's name reads the list fields (`{list}`, `{list_id}`, `{place}`) of the nearest list on its origin, whether or not that list fills one of its library type's levels;** where none fills one, the entry goes where it would alone.
  A search is no such list: its entries read nothing of it, and each picks its own library type (`shipped.ts`, `landsAlone`).
  So a playlist's tracks with no track number take its places under Music (`{track|place:02}`), as old Arroxy's `%(playlist_index)` numbered them, and a creator's uploads that a site lists as a newest-first playlist take their date numbers under Channels.
  Why: `{place}` is the entry's number in the list it came from, which the folder it lands in doesn't change.

## Engines

- **An engine is a downloader, which gets, a processor, which makes, or one for texts: a hearer, which writes down speech, or a translator.**
  The fetch gets what the planner picked from the offer, as the site serves it, repairing only a stream the site served broken, such as with yt-dlp's fixups.
  Every change to the files, from merging to tags, is a Media pass, which makes no network request and re-encodes the picture only for Convert or a cut made exactly.
  Convert re-encodes the whole picture into the codec the user picked, only where the site served another or, for H.264, one not every app plays (8-bit 4:2:0 at a constant frame rate, SDR), in the words Conversion quality and speed set, which Media turns into each encoder's own numbers on the core's computer.
  With a frame-rate cap set, Convert also brings a picture above it down to the cap, dropping pictures and blending none; when only the rate makes it convert, H.264, H.265 and AV1 stay what they are, and any other codec is made in the one `rateCodec` gives (`planner.ts`).
  A quality word aims at the same look on every encoder of a codec: the processor's numbers are the anchors, and each card's are matched to them by measurement where the card was at hand (`media.ts`, `encoderSpecs`).
  Below Higher, a conversion into a codec no less efficient than the download's whose picture came out at a higher rate than the download's runs once more, at a lower quality chosen to come out under that rate, or under a peak limit where that wasn't measured to look better.
  Where the quality chosen still came out above the rate, it runs a last time under that limit; the smallest file stands.
  A picture that didn't grow isn't made again, and keeps its word's look (`media.ts`, `madeSmaller`).
  It runs on a graphics card's encoder when the `encoder` setting allows it and that encoder passed Arroxy's trial on this computer, kept until FFmpeg or the OS changes or a person tests it again (a trial cut off for its time only until the core stops), in a GPU slot; a card that fails one picture is marked failed and the processor converts that picture, with a notice.
  An exact cut without Convert re-encodes only as much as the codec needs.
  Media decides where a copied cut lands, by the product rules (`media.ts`, "A copied picture is cut on its keyframes"), because it needs the landed ends before the run, to shift chapters, cut subtitles and record what the library kept; the processor decides how to copy cleanly, and any later processor honors the same rule for where a copy ends (`processor.ts`, "Unless `exact`").
  A cut on keyframes starts where its copied picture does: a section on the keyframe at or before the start asked, SponsorBlock's stretches as `snapKept` (`media-cuts.ts`) moves them, and its sound starts there too, so a cut never opens with picture and no sound; the library records that start, and every later cut of the file (chapters, subtitles) is placed from it.
  A sound that starts more than a packet after its first stretch's start keeps its place in the picture's time.
  A new processing feature is a new choice and a processor that honors it.
  Why: every downloader and every file on disk gets the same processing, a fallback to another downloader can't change the result, only a conversion or an exact cut the user asked for, or a clip's own stretch, costs picture quality, a profile means the same on every computer whatever its encoders, and no copied cut runs on past its end (`docs/adr/0006-downloaders-only-download.md`).
- **A part of an item is fetched as only the pieces of each format that cover it, by the downloader's own transfer, and never as the whole, not even as a fallback.**
  The pieces come from the format's own index: an MP4's `sidx`, a WebM's Cues, an HLS playlist or a DASH fragment list.
  The speed limit, the route, the site's proofs and the progress then hold as for any download, since only the downloader's own transfer carries them.
  A format with no index of its pieces (`Format.noPart`) is left out of a plan for a part, and a part that none of an item's formats can make is refused, with the reason: an edit setting it is refused `no_part_format`, and a task whose probe learns it fails `section_no_part`, fetching nothing.
  The downloader joins the pieces and starts every file on one keyframe, the picture's at or before the part's start, and says where it is in the item (`Fetched.starts`); Media cuts the rest as it cuts a whole file, the stretch shifted by it.
  Where a segment starts in the item is the playlist's own lengths added up, except for MPEG-TS and fragmented MP4 segments, whose own first timestamps say it (`clock.ts`): a packager may round its lengths, so the sum drifts further the later the part starts, and a stream's clock starts where its encoder put it.
  The first bytes of a few segments, and of an fMP4 playlist's init, are read for that, never the whole of any; a playlist that has a discontinuity or an AES-128 key, or whose first bytes carry no timestamp or can't be read, goes by its lengths.
  A DASH fragment's length is the manifest's own count in the media's timescale, so its sum stands.
  Why: a part is small and the whole is large, and FFmpeg fetching it ignored the speed limit, showed no progress, left an `https://` or SOCKS route and refused streams the downloader's own HLS transfer takes.
  Ruled out: FFmpeg fetching the part, and patching each of those; downloading the whole and cutting it; one extra segment before the part as a margin for the drift, which grows with the start, so no fixed margin holds; a sparse file with the pieces at their original offsets, which the downloader's own transfer can't write, and NTFS allocates unless flagged.
- **The engine interface is a package of its own, `engine`,** depending only on Effect: `core` imports it, and each engine package imports `engine` and `youtube-links` (a site's link shapes, which Sites and its engine both read) and no other package of Arroxy's, nor any module that starts a process; lint enforces both.
  Why: an internal interface tied to the wire would put every engine change through the contract-change check.
- **An engine for texts is Arroxy's own script around its author's WebAssembly file,** in a process of its own on the Node Arroxy runs on (`textProgram.ts`); the script and the file are built from pinned commits (`scripts/engines/build.ts`).
  Stop ends the process, and a hearing goes on later from the moment its last report names, so an engine keeps no state.
  Why: one build serves every system, and none of it is a program Windows can refuse for having no signature; a step of the engine's takes seconds and can't be interrupted, and a crash or its memory never reaches the daemon.
  Ruled out: native libraries, whose files each need a signature on Windows, and a thread of the daemon's.
- **Engines own no task's state between calls but their resume notes;** Tasks keeps each task's state and work folder.
  A downloader's resume notes are its own files in the work folder, beside the partial files they describe: created, moved and deleted with them, taken for none when they make no sense, waited for when their file can't be read for now, and written so that a crash mid-write never loses a note already made.
  A stopped call can't tell a pause from a cancel; resuming makes the same call with the same folder, as after a crash.
  How far a partial file counts is the core's to say, never the file's length, which after a power cut covers bytes that were never written: a fetch's files are flushed and their lengths noted every few seconds and at its end, and cut back to the note before the next (`partials.ts`).
  The engine only names what it left and, for a stream, how many pieces its file holds (`Downloader.leaves`).
  A step's file is flushed before it is recorded or named as finished. Library flushes it again before it takes its place, since on Windows another program may have held it, and keeps a person's old file beside the new one where another program holds that one all along.
  What an engine keeps across tasks, such as a server or a warm tool, lives in a scoped layer held while tasks need it, with one warm instance per identity and route.
  Everything a user chooses is known when the probe ends, so a torrent's probe fetches its metadata.
  Why: Tasks owns each task's state (`docs/adr/0005-engines-are-calls-core-owns-tasks.md`), and notes that live and die with their partial files never disagree with them, as a copy in the database could, and a 10,000-post gallery doesn't start a process per post.
- **A downloader never goes on from another file or another version of it.**
  Before it goes on from what a stopped fetch left of a whole file, it compares that with what the link serves now, and once more when the file is whole, since a tool goes on by itself after a dropped connection (`sameFile.ts`).
  What differs, or can't be continued at its site, is deleted and starts over; one its drive won't give up makes the fetch wait, never go on.
  A comparison that doesn't get through, as at a refusal, a sign-in page or a network that lets nothing through, says nothing of the file and deletes nothing: the link is looked up again, and where the site refuses a second time in a row, the file goes on without that comparison, since such a site may serve the tool alone, and starting over at each pause would never finish a large file there.
  Then the tool's own request tells of a change: yt-dlp's for the rest carries the version tag or date the file was begun with (`If-Range`), which a changed file answers whole, so the file begins again and the download says so.
  A change that keeps the size can't be seen where such a site gives neither or ignores the condition, nor where a site that answers the comparison gives neither and the compared stretches are the same.
  gallery-dl's answer is held to what the site said as the file was begun and to the last stretch kept, which it asks for again with the rest, by an add-on in Arroxy's builds of it, and a changed file is asked for whole (`arroxy_version_gallerydl.py`); a gallery-dl without the add-on, or a file nothing was noted of, starts over instead.
  For a person's own link to a file, the fetch fails `start_over` first, deleting nothing, so the core can say why; told to begin again (`fresh`), it deletes what is there and starts.
  `Instance.continues` answers the same question of a new link without fetching, and never takes one unchecked, since it may lead to another file.
  It asks as the tool will, for all the rest, and hangs up, since a site may serve a small range and answer the tool's with the whole file; a download's own link is asked so only before it starts over, else for a small range, since a site may allow one download at a time, or count each.
  Such a link's name, size and whether its site can continue it come from one request for its first few kilobytes, made in the downloader's look-up and only where the link gave bytes of no media type.
  Why: a file's length says nothing of what is in it, and a mix of two versions passes for finished until someone opens it.
  Ruled out: keeping the old file beside the new one until that has bytes, since a crash or a drive that won't delete one leaves two to tell apart; comparing in the core, which would have to know how each tool asks; looking at every link before any downloader reads it, a request too many wherever a good reader exists.
- **A large file straight behind a link comes over several connections, by aria2-next behind yt-dlp's adapter** (`engine-aria2/src/aria2.ts`): the rest of Arroxy sees one downloader, and every other fetch, and every look-up, is yt-dlp's.
  Only where the site says the file's size and version and can start in the middle, since without those a stopped download couldn't go on and a mix of two versions couldn't be told. Whoever began a file goes on with it.
  Where aria2-next is missing, or got nothing at try after try though the site serves the file, yt-dlp begins the file again, as it can't fill the holes several connections leave, and the person is told.
  What is kept goes only once yt-dlp has a byte; a person's own file goes the way of one its site can't continue, so its link is asked again first, and a person who was told that it is kept decides.
  The downloads that run at a site share its connections evenly, at least one each (`site-gates.ts`, `Pass.several`), and aria2-next opens and closes them as it runs: one has fewer as soon as another begins, and more only once none has begun or ended for 10 seconds, since small files come and go. One that still waits for a slot has not begun.
  A site that ended a run by refusing several, and then served the same file over one, gets one from each download for an hour; refusals that aria2-next gets past by itself, with fewer, it keeps to itself.
  Why: two large files at once would open twice what the site's rule allows, and a site that refuses the fifth would refuse both. A download of yt-dlp's counts as one that shares, and keeps the number it began with, since it can't change that.
  Its half file has its full length from the start, so the core holds it (`holds.ts`): what the tool has is noted only after a flush, and counts only while a mark past the file's end shows that the tool hasn't begun it anew.
  Why not a downloader of its own: both read the same links, so each place that looks a link up would have to agree with the other on whose it is. Why not aria2: it goes on from a changed file, and takes no SOCKS proxy.
- **The resolver inside Sites owns every fallback:** which downloader takes each link, the identity ladder (see Sign-ins) and the ladder across downloaders.
  Moving to another downloader ends the fetch with that downloader's fresh offer, which Tasks takes as the probe's end, so the planner picks again from it, since a downloader fetches only from its own offer.
  A site's order names the downloaders that have a turn at its links, best first, by what a link names (an item, a list, or anything else) and by the identity the step goes out as, each row with the measurement behind it (`scripts/tools/orders.json`, read as `orders.ts` says).
  Since the order reaches every Arroxy that takes the list, a downloader that needs an adapter older ones lack goes under a kind of link they never ask for: Facebook's posts and pictures are `post`, since gallery-dl by itself takes another post's pictures there (`engine-gallerydl/src/facebook.ts`).
  It is data beside the pins, kept by hand from the census's measurements (`pnpm census`, `packages/core/test/census/`), which probes a sample of links with each downloader and reports where a row and what it measured disagree, but never rewrites a row, since a generated order has no reason a reader can find.
  The signed tools list carries it as `orders`, so a changed order reaches an installed Arroxy with the next list and needs no release.
  The core reads it entry by entry and never fails the list for it: a site or shape it doesn't know is never asked for, a downloader it lacks is skipped, and a list left empty gives no order, so that link goes down the claims.
  A list that changes the order, or a tool's newest version, wakes every wait the core holds, as one that changes the refused sites does; a wait a newer downloader may lift tries again once that version is set up (see Failures, A wait a newer downloader or time may lift).
  At a site with an order, a link that names neither an item nor a list, and one its rule marks as a video among posts (`Named.video`), as X's Spaces and broadcasts, goes by the order's `video` row, unless a downloader claims it as its own.
  A link at a site with no order goes down the claims, a downloader at a time (`engine/src/values.ts`, `Claim`): those that read it for sure, then those that may (gallery-dl for any web link), then the catch-alls (yt-dlp's generic reader, last).
  A site with a rule skips the downloaders that only may read it, so it is read as before gallery-dl read every web link, and the catch-alls where a downloader claims the link as its own, so a catch-all never reads a page after the site's own reader answered, as the fixture site's items are its own downloader's alone.
  Each downloader answers for itself, in its probe and before any request, whether it reads the link, and Arroxy copies no tool's list of sites, so a tool updated through the manifest brings its new sites.
  Each downloader has one turn, and the first that reads the link ends the ladder; none is asked to compare (`docs/adr/0015-downloaders-tried-in-order.md`).
  A downloader's own answer (the error class `downloader`) passes the step to the next downloader from the step's own fiber: at once after "can't read this" (`no_reader`), since no request went out, and after the site's spacing after any other, since one did.
  The site's own answers stop the ladder: a wall goes on to the identity ladder (see Sign-ins), and a rate limit, a removed item or the site's final word end the step as they say, except a gone where the site's private items read as gone signed out (`privateLooksGone`), which is one downloader's answer.
  A ladder nobody won ends by one rule (see Failures).
  The step keeps its turns in memory beside its attempt, so a step offered again, as after the spacing, goes on at the next downloader, and a hold the ladder ends on starts it again from its top.
  The downloader whose attempt ran last is the step's attempt's engine, which every client shows as the rung used.
  An item's offer and key never depend on the rung, since the key comes from the site's rule (`docs/adr/0010-items-keyed-by-site-id.md`).
  Why: a user never picks a downloader, and a link read by the tool that knows its site is not lost to a catch-all or to a copied list that drifts from the tool.
  Ruled out: a copy of gallery-dl's patterns in the manifest, which drifts from the tool and holds patterns only Python can run; a rule for every site gallery-dl reads; a resident gallery-dl to answer faster, an undocumented mode and a lifecycle of its own.
  An ask costs a process start of gallery-dl on every link it can't read, measured with the pinned build at about 0.8 s on Linux x64, 2 s on Windows x64 and 0.13 s on Linux arm64; a site with a rule never pays it.
  A step whose downloader can't go out on its route fails at once, naming the route.
  Downloaders keep only what they alone understand, such as yt-dlp's player clients.
  What a site demands of every client, such as YouTube's PO token, its site proof, is the site's: Sites makes it (`minter.ts`) and gives each attempt a way to ask for one (`Run.siteProof`), never a proof made in advance.
  The downloader asks when it needs one, naming what it is bound to, and goes on without one when the answer is none.
  Why: one place for fallback shows which rung was used, what an item holds never depends on which downloader probed it, and a downloader made for one site, such as a YouTube downloader of Arroxy's own, is a change to that site's rules that needs no second copy of its token.
- **A probe has ceilings, which Sites owns:** each adapter reports the requests its tool's output shows (`ProbeReport.requests`), and Sites stops a probe that makes too many for what it has listed, or reports nothing for too long, by closing its scope, which ends its processes (`sites.ts`, "A probe's ceilings"). A fetch has none.
  Why: a tool that goes round, as yt-dlp did for about 270 requests on one Reddit post, or hangs, holds its slot and spends the site's patience, and no adapter needs to know the numbers, so they change in one place.
- Which identities a site's proof serves, and the notice an ask answered none gives, are Sites' (`sites.ts`, "On a site that demands a site proof").
- **The core refuses the sites its manifest names, before any engine, and says no reason:**
  Host's signed manifest lists URL patterns, matched on the whole cleaned link as yt-dlp matches its own refused sites, so a pattern with a path refuses only that path:
  yt-dlp's list of sites that use DRM for all their videos, copied at the pinned version, since no Arroxy engine gets around DRM, and the sites the maintainer switches off, which beat every engine and every site rule.
  Sites checks every link before an engine starts on it or a request of Arroxy's goes to it (`sites.ts`, "Whether the manifest refuses `link`").
  `add` skips a refused input and `plan` ignores it, both naming its site (`site_refused`); a task that meets a refusal later, such as one added before its site was refused, fails `site_refused`, which a Retry passes once the site is lifted; a newer manifest that refuses more ends the running attempts at those sites the same way, and wakes every step Sites holds to meet its refusal.
  The manifest in force refuses even past its expiry, and nothing turns a refusal off.
  Why: the reasons for refusing in the core are `docs/adr/0014-remote-site-refusals.md`'s; a newer manifest reaches every running install within about an hour, and a refusal that says only that Arroxy doesn't download from the site needs no new code or release when a site is refused for a new reason.
- **A post's video hosted at the post's own site is an item of its own, never one of the post's parts:**
  a post whose only media is one video is that video's item, under the post's key;
  a post with images and any video of its own, several videos, or a video it embeds from another site is a list of kind `post`, whose own parts are its images and whose entries are its videos, each keyed `<post id>#<the video's own id at the site>`, as a feed's episode is by its GUID, and the videos it embeds, each under its own site's key.
  The site's lister names, for each video, the link and id where the site's video downloader finds it (`handOff`) where it can, and Sites hands the video's probe to that downloader in the same step (`sites.ts`, "The hand-off").
  A listed row whose offer is handed off gives the walk only the part kinds it holds, which screen a binding kind without an entry probe.
  No library type's level takes a `post`, so a post's videos land with its uploader's other posts. gallery-dl's own yt-dlp path stays off, and what surrounds a post (quoted posts, link cards, replies, avatars) is off in every downloader.
  Why: one video downloader per site, updated through the manifest, picks formats for every video there; a video is one item however its post was added, so it is had across adds and kinds, and a removed one fails only its own task; and an embedded video goes out under its own site's sign-in and pacing (`docs/adr/0010-items-keyed-by-site-id.md`).
- A post's video keeps three accepted gaps, each rarer than the rule its fix would break (`sites.ts`, "A post's video keeps three accepted gaps").
- **The app works fully with open tools alone,** such as yt-dlp and gallery-dl: the app (shell, core and clients) is AGPL-3.0-or-later, and the gate suite passes on a build whose engines run only open tools.
  Every engine's tool runs as a separate process the spawner starts, and the refusal check stays in the core in front of every engine.
  Why: a user can build, run and check the whole app from its source, and no engine gets past a refusal.
- **Every link and every item has a site key,** which rules, sign-ins, pacing and cooldowns go by: the link's applies to its probe, and the item's, keyed from the item's own link, to everything after; an error's sign-in or cooldown belongs to the site of the host that gave it.
  So a page whose video's site asks for a break waits for that site, whose own downloads wait too, while the page's site goes on; the next pages of the same list, whose videos are most often there as well, wait with it without being read (`sites.ts`, `videosAt`).
  A host of the page's own domain is the page's site here, since one service answers for both and one account opens both (`limitedSite`).
  A page's look-up that ends at a video another known site refuses for who asks, as for age, goes on in the same step as a look-up of the video's own link, so that site's sign-in is asked for and neither site gets the other's.
  An item's id is the site's id for what it serves, such as a post, not a media file, as `recognize` names it from the item's own link, or, where the site rules say that link names the item only by a name its owner may change, as a SoundCloud track's slug, the site's own id its downloader reports beside it (`Offer.siteId`); an adapter's tool ids stay inside the adapter.
  Known sites list their hosts in the site rules, which say how each site's pages, accounts and share links are keyed (`sites.ts`, "Site rules").
  Arroxy's own sites are the fixture site, the local site and BitTorrent; the fixture site, with its downloader, exists only in a dev or test core, which its start's `--fixture-site` makes one, so a user's core reads its links and its key as any other host's.
  Why: an embedded video is its own site's business, and one function in the site rules decides identity, so two adapters can't disagree on it (`docs/adr/0010-items-keyed-by-site-id.md`).
- **A listed row may carry its own id at its site,** such as a feed episode's GUID, which keys its entry and its item where the site rules say, rather than the link it gives, and the entry's task knows its item by that key.
  Why: a feed that moves an episode's file to another host still lists the same episode.
- **Each downloader call gets its attempt: an identity, a route and a spacing,** and every request its tools make goes out on that route, as that identity; so do the core's own requests to a site, such as "still signed in?", and Explore's.
  A request that needs no account, such as a site proof's minter, goes out anonymous on the route.
  Host's own downloads, of tools, models and Arroxy's updates, go out on the route set for every site.
  Release 1 has that one route for every site; a route for one site can come later as a field of that site's record, since cooldowns and warm instances already go by site and route.
  The route Arroxy ships follows this computer's proxy: the core reads it from the OS itself (`@arroxy/os/systemProxy`: the registry, `scutil --proxy`, or the environment the app started with), at most once every 5 seconds, so a VPN app turning its proxy on or off is followed with no restart, and resolves it into a route per request, directly for a host the OS sends around the proxy.
  A proxy the OS sets by a script (PAC) or by discovery (WPAD) is none the core can follow: a typed proxy enabled beside a script is taken, a script alone goes directly, as old Arroxy's tools did, and Settings says so; a dev or test core, under a home of its own, follows no proxy of the computer's.
  A read the OS fails keeps the last answer for up to a minute, and before any answer or past that holds the route as the computer's proxy down: no request goes directly for want of an answer.
  The tools get a proxy's address, which may hold an account, in a config file of the run's own that a run can't go on without, never as an argument nor as the proxy variables, so every request on a step goes out on the one route its attempt names, held as `system_proxy_down` while the computer's proxy takes no connection.
  A share link's and a thumbnail's request, each redirect of theirs and the one asking whether a sign-in still stands take the route of the link they ask, so one that leads to a host the OS doesn't send around the proxy goes through it.
  The identity is a value of the engine interface: the engine's own requests go out as it through the run's HTTP client, and a tool that takes a cookies.txt file gets the run's own copy as a path; only Sign-ins reads or writes a cookie; `get` says whether a step went out signed in.
  Why: a proxied user's traffic never goes direct, a cooldown sits where the requests went, and a sign-in that isn't cookies changes no downloader (`docs/adr/0011-every-request-on-the-users-route.md`).
- **Every thumbnail a client shows comes from the core, never from the site:** `get` of an item's thumbnail is Sites' `thumbnail`, which serves it from a cache in the data folder or fetches it with one anonymous GET on the route, never from this machine or a private address (`sites.ts`, "Thumbnails for clients").
  Why: every request goes out on the user's route (`docs/adr/0011-every-request-on-the-users-route.md`), and a link a site or a crafted listing gives can't reach the user's network.

## Site pages

- **A site page is a read of what a site shows at an address, never an add:** `get` of a `site_page` ref gives its kind, header and first rows, and `find` of its `site_page_row`s pages the rest with `find`'s own `page.after`.
  A page read finds out no offer: what a person downloads or plays from it goes through a look-up, whose probe is a task's (`docs/adr/0004-every-add-is-a-task.md`, `docs/adr/0016-a-site-page-is-a-read.md`).
  Pages are not stored: reads are cached in memory per address and page token, and a token never outlives the daemon's start.
  An address no reader takes is `viewable: false` with a reason, a normal answer.
  A video's comments (`find` of `site_comment`) and a search box's suggestions (`get` of `search_suggestions`) are reads of the same kind, on the same pacing and cooldown as the site's pages; a newer suggestions ask replaces one still waiting for its turn, so typing never queues requests ahead of a page.
  A watch page's rows are the videos its site relates to it; while `related_videos` is off the core gives none, and no page after them, to every client alike.
  Why: a look-up per page would write an add, a task and its entries for every click and wait a downloader's process start per page.
  Ruled out: a page reader as a lister in a site's downloader order, which would make browsing write list tasks.
- **The language of titles is one setting, `title_language`, for lists, searches and site pages alike; unset, it is the language Arroxy is shown in to the person who asks, or who added the list.**
  A download's own look-up is never given it, so its file keeps the title its uploader wrote.
  A list is listed in English, and a second run beside it reads its videos' titles alone (`titlesBeside`), so its name, its folder, its counts and why it failed never depend on the setting.
  A row keeps its English title too, for a title filter written by it.
  A site page is read once, in that language, and a count it words is read by that language's words or left out, never guessed (`counts.ts`).
  Why: a video under two titles, one in Downloads and one in Explore, looks like two videos, and a file or folder whose name follows a translation changes with the setting.
  Ruled out: listing once in that language, where yt-dlp reads views wrong, loses which videos are still to come, and names the list in it.
- **Sites reads pages through one reader per site (`packages/pages`), anonymous, on the route, under its own pacing of two at once 250 ms apart and the site's cooldowns.**
  A reader's `recognize` says, with no request, whether an address has a page and its canonical form; its `read` gets the route's client only, never a sign-in.
  A page that needs an account offers Look it up, which the downloader's identity ladder serves.
  Why: an account spent on browsing can be blocked at the site, and a site's "confirm you're not a bot" marks the connection, so answering it with the account risks the account from a flagged address.
- **A site's link shapes are parsed once, in `packages/youtube-links` for YouTube, which Sites, the yt-dlp adapter and the reader all import.**
  Why: three parsers of one site's links disagree sooner or later, and a link one reads as a list another read as a video.
- **YouTube's reader is the only package that imports YouTube.js (`packages/pages-youtube`); it runs in the daemon and evaluates no site code:** its sessions make no request at creation, the library's JS evaluator stays the one that throws, and its platform `fetch` fails, so every request goes through the reader's own.
  Why: the spawner runs tools because they execute code Arroxy doesn't control; a parser of JSON doesn't, and its responses are capped at 8 MB, which bounds a parse.
  Ruled out: a worker thread per reader, which would need its own route clients for a risk the cap already bounds.
- **A reader maps a site's nodes to rows from an allow-list of node types:** a node it doesn't map, such as a new ad slot, is dropped, and only a mapped node that fails to parse makes the read partly read.
  Shorts and ads are never rows, but a channel's Shorts tab lists its Shorts.
  A page it can't read at all is `unreadable`; the site's refusals (HTTP 429 or 403) are the site's cooldown, which downloads share, and an empty answer the site didn't mark backs off that read alone, once, and is never the site's cooldown.
- **The front builds Following from Library's followed lists and Sites' cache of each one's newest uploads, which a refresh reads within a budget.**
  `find` of site page rows with `following` gives the newest videos of the followed channels, newest first, and its next pages read only what the first page's check kept.
  A refresh reads at most 50 channels, never checked first and then the least recently checked, three at once as page pacing allows, when Following opens and its newest check is over 30 minutes old or the person's title language changed since they last opened it, or when they ask; a refusal stops the rest and the answer says when it goes on.
  A channel that reads as missing is marked gone on its record and stays followed, to be unfollowed.
  The cache (`sites_channel_rows`) holds nothing the site wouldn't give again, so a migration may drop it; a page read writes no Library record, and only the Follow edit does.
  Why: one list for every followed channel needs no account, and a bounded refresh keeps Following from becoming a crawl of the site.
- **Playback is the core's: a downloader that can play gives the formats' indexes and reads, and the daemon serves them to the session that asked.**
  A downloader may implement `play`, which gives each picked format's index (its first bytes and its entries, or `whole` for a file with none) and `read(from, to)`, and keeps the site's transport rules itself: requests of at most 4 MiB, the format's headers, the attempt's route and identity.
  A read the site refuses as expired fails with the `reprobe` class.
  Sites runs `play` as a step of the watch look-up's task, with no download slot, no place in the site's limits and outside the speed limit, since it plays in real time, and keeps the engine's scope open as long as the playback lasts.
  `edit` with `play` on that task, from the session that holds it, answers that session alone with paths under `/play/<id>/`: a DASH manifest written from the indexes, each format's file with correct `Range` answers, and captions as WebVTT; or the one muxed file, to play whole.
  The ladder is the offer's separate pictures, one per picture size with H.264 first, and one sound; where the offer has none, the muxed file nearest 360p.
  Where it has neither, its formats the site serves as HLS play as HLS, those that carry picture and sound one per picture size, else its pictures one per size beside one sound, which the master playlist names as their audio rendition.
  The daemon serves a master playlist and each media playlist rewritten to its own `seg/<token>` paths, and fetches each segment through the engine on the user's route.
  A live stream plays only as HLS, and only from a watch look-up: its task's probe goes out `watching`, the one probe that turns a live stream into an offer, marked `live`, while every other look-up of it fails `live_not_supported_yet` as before.
  That offer is never kept as a fresh offer, so no other probe is answered with it, and an add's Download of it is skipped `live_download_later`, starting nothing, until live recording is built.
  A watch look-up a Download covered before its offer came probes as any download does, and an engine never fetches a live offer's data, failing `live_not_supported_yet`, so no race between the two turns a watch into a recording.
  The play answer marks it `live`, with a length of 0, and its media playlists move as the site serves them, so a player seeks only within the window they hold.
  Why: a stream still going on has no index to read and no end to download, and only the person watching it asked for it as it happens.
  When a read fails `reprobe`, Sites forgets the item's fresh offer and the task probes again, at most once per 15 seconds, and playback goes on from the new offer under the same id; a second failure ends it.
  The id is never in a record, and playback ends with its session, its task or a restart.
  A playback's retries are its own, so a failed play never holds the task's download.
  Formats with no single-file index that the site doesn't serve as HLS (DASH fragments) are not played, only downloaded.
  Why: URLs are signed to the route that resolved them and expire, so only the core, on the user's route, can fetch them; and a client that played them itself would copy the transport rules and break with them.
- **A client reads the playback's paths beside the endpoint it reaches the core at, over HTTP:** the renderer takes its WebSocket endpoint's folder as the base, the daemon's loopback server in the app and the dev server's `/core/` in a browser, so no host or port is built into it.
  The dev server's `/core/play/…` sends a GET or HEAD of its own page on to the daemon's `/play/…`, at the daemon's loopback `Host`, with no `Origin`, as a media element's request, and streams the answer back; nothing else of the daemon is reachable through it.
  A browser sends no `Origin` with a same-origin GET, so that path alone takes its page's `Sec-Fetch-Site: same-origin` as the page's own; the socket and the proof still want the page's `Origin`.
  Why: the daemon answers CORS only for the app's origin, so the dev renderer, served from another origin, reads a playback only through its own server; as the rest of the dev core path, it serves only a page on this computer, so a phone's page can't play through it.
- **A video's page offers Follow channel for the channel its header names,** by the key the site rules give that channel's link, as the channel's own page does.
- **Page reads run at most two at once on a route, 250 ms apart.**
  Why: a page read is a request to the site like any, and a person's clicks must not become a burst.

## Sign-ins

- **Sign-ins live in the core, one per site, fed by sources:** Off, Explore (pushed by the desktop app), the browser extension (pushed by it, only for the sites the user turns on there), a local Browser, read only for the sites the user picks it for, and a cookies.txt File (never rewritten).
  The core uses the best source that has a working sign-in unless the user sets a mode, globally or per site.
  Release 1's sign-ins are cookies; a token sign-in is an architectural change of its own.
  Why: CLI, self-hosted and extension users need ways in that don't depend on Explore, and the user's own browser holds real accounts that downloading can get banned.
- **A sign-in from the browser extension is one site's, from one place** (`extensionSignIns.ts`; the contract's `CookiePush`).
  A place is one container or profile of one installed extension, under a random name the extension made, so that two browsers, or two accounts in one, never mix.
  The core keeps the cookies by the site the person turned on, with the browser they are from, and only that site's downloads use them, whatever hosts it shares with another;
  a cookie a parent's host keeps to itself is left out, as is one no cookies file can hold, and the rest still sign the site in.
  The place the person pressed for last holds the site (`pressed`): it alone is asked, and may renew the sign-in or take it back. Any other's push is skipped `not_held`, and its extension takes the site off its list.
  So a site removed in Arroxy, or turned Off, stays out until the person asks for it in the browser again: Arroxy can't remove a cookie from a person's browser, so nothing else would say that they mean it.
  Only the extension's own session pushes as it, one site at a time, and never for a name many sites share, such as `com` or `github.io`, whose sign-in doesn't offer it either.
  An add says its place too (`AddFacts.place`), which the core keeps to itself: no record, report, log or refusal shows one.
  While a place holds a site, that place's sign-in alone is used there, and the site's record shows the extension's mode; its own mode stays as it was, unused, and Off stays Off.
  Only the person hands the site back to it: by a Stop, by removing the sign-in in Arroxy or by any pick of a source there.
  So such a pick is a delete (`letsGo`), at a site held by no one too: an agent's `write` is refused it and its `delete` asks the person, and in Arroxy's window it is one press.
  A browser that is signed out, as one that clears its cookies on closing is, says so with an empty push, which is no Stop: the place still holds the site, and its downloads wait for a sign-in.
  Why: otherwise a download the person meant for one account would go out with Explore's or a file's, unasked, as soon as the first was gone.
  A press whose cookies sign no one in changes nothing (`not_signed_in`).
  A site that a newer version names otherwise keeps its sign-in under the new name where it is clear which one it is; where not, the cookies go, and the site stays held by no one until the person acts.
- **What the person wants of a site is one record in the extension, on or stopping, and a Stop ends only on Arroxy's own word** (`background/signins.ts`).
  A sign-in is noted before it is sent, as one to take back until Arroxy says that it keeps it, so one whose answer was lost goes again.
  Where the browser can't save that note, nothing is sent; a list it can't read is never written over; and the person is told of either.
  A Stop is listed as stopping, and told whenever Arroxy may be there, each minute, as the browser starts and as Arroxy does, but never opens Arroxy; the browser's permission goes back at once.
  Downloads that are running as it is pressed end with the cookies they began with; no later one gets them.
  The last press wins: a place counts its pushes (`order`), and one that comes after a later one is skipped, as on a line that broke.
  While Arroxy isn't installed, a Stop stays listed.
  Ruled out: a press that changes the site's own mode and a Stop that puts it back, where whatever ended the sign-in otherwise left the wrong one of the two;
  a list of what is owed beside the list of what is on, where a Stop that met a press was lost between the two; one jar for the extension, as Explore has, where a second browser's push replaced the first's and one site's cookies signed in its neighbours;
  and the extension saying itself whether an add came from the right container, which it can't know of the site a redirect leads to.
- **Two browsers by one name, as after a profile is copied, lose what either gave, and both start anew** (`extensionSignIns.ts`, `meets`; the contract's `ExtensionSpeaks`).
  Each call that names a place, an add's included, says which life of the browser's memory it is from, a name that never reaches the disk, and when it was sent.
  One browser's lives follow one another; a life that speaks before and after another is another browser, whatever came late.
  Then the core forgets every sign-in that name gave, and that any add is from there, holds those sites for no one, and has each browser take a new name and ask the person again.
  A life that still listens as another speaks is asked to speak again, so two in use at once are told apart within a moment.
  Doubt ends the same way: a browser that can't keep its life in memory, or a clock that was set back between two lives, which costs one browser its sign-ins, and it asks again.
  A Stop that still waited there gives its site back to its own setting first.
  The core remembers who spoke only while it runs, so after a restart both have to speak once more before they are told apart.
  Until the browser that spoke first speaks again, a download in the other may go out with its sign-in, and two that are never open together aren't told apart.
  A person who copied a profile ends that by removing the sign-in in Arroxy, under Sites.
  Firefox counts its containers from the start again once they were all turned off, so a new one may get an old one's number and with it that one's sign-in: seeing it would take a permission that turns containers on for the person.
  Ruled out: keeping the first one's, since which came first is a guess after a restart; and waiting to see whether both still listen, which missed a copy that had nothing turned on.
- **A download the browser extension added asks before it goes out as the person's account,** whatever source that sign-in comes from, Explore, a file and the browser included (`spending.ts`), unless it was added from a page of the site's own in an ordinary window:
  one added from another site's page, from a page that doesn't say where it is or was sent in the clear, from a private window, or taken over from the browser's own downloads waits for their yes, and so does one that would use the extension's sign-in from another place than its own, or from none it names.
  It asks only where the account is needed: where the site's use merely prefers it (`better`, `always`), the download goes signed out, since a better file is worth no question.
  It is asked as the attempt is about to start, on the site the request goes to, so of the one a share or a redirect led to.
  What goes on from a downloaded file later, such as its text, asks as that file's first download did, as long as that is still in the list.
  The question is the `sign_in` wait with why `ask_first`, and the yes the one that sends an account past a closed site (`accountOk`), which here holds for the whole add, over a restart too, and lets go of all of it that waits;
  **it is to one sign-in, never to a site** (`Credential.surely`, `accounts`): the same site signed in from another source or place, by a new press, or with another session, asks again, a retry, a new link and a list's later entries included.
  Where no rule names a site's session cookies, two accounts from one source can't be told apart, so there the yes is to the very cookies that were shown.
  Once a download went out on it, it is to the account as well as that can be told (`Credential.account`), so it covers later cookies there, for the rest of the add too, or each renewal by the site would ask again.
  **The question stands until the download goes out** (`spending_asked`), saved with it, so pause, resume, Start now, another hold in its place or a restart lose nothing, and no agent gets past what only the person may answer.
  Beside it, `try_without_account` has the download go on signed out, to ask again only where the site shows it to no one so.
  It is answered in Arroxy's window, the CLI or a window of the extension's own, never in a frame in a page.
  That window shows the download, its site, the page it came from and whose sign-in it would use, and sends the very sign-in it showed with either answer: the core refuses one about another, and the window then shows the new question and never answers it by itself.
  It takes no press until its buttons have stood in front, unchanged, for half a second.
  Why: a site can trick a person into a press, and a press on one site would otherwise spend their account at another, or tie a private window's download to it.
  The extension writes the page's address itself, so this bounds what a page can trick a person into, never a changed extension.
- **The extension pushes fresh cookies only when asked, and no download waits for a browser that is closed** (`signins.ts`, "The extension is asked for its cookies").
  A download of its own about to go out with its sign-in waits 10 seconds at most (`browser_sign_in`), and only while the browser that holds the site is there: it listens, as it does until the last download it added has ended, or it has just added a download or pressed on one, a call that names the browser (`begins`).
  So the first download after a quiet while, or after Arroxy was closed, goes out as whoever is signed in by then, though the extension listens only a moment later; it is told at once what is wanted.
  With the browser closed, as for a queue that outlives it, a download goes out at once with what the last push left.
  Where the browser is there and gives none in those 10 seconds, the download asks the person first (`ask_first`, `unheard`), since the last may be of an account they have left.
  So does each that is about to go out within a minute of that question, and one yes serves the whole add.
  Cookies that come late let it go by itself, but only as the sign-in it shows; where they are another one, the question changes to that (`changed`), which no later cookies answer.
  At a site whose rule names no session, nothing tells two accounts apart, so any other cookies than those it asked about count as another sign-in, and the question says that it may be another account.
  Where the person's own press in the extension sent them, such as Send again, that press is the yes.
  It asks wherever the account would go out, also where the site's use merely prefers it, since the download was to go signed in without a question.
  A yes readies the download, and the browser may be asked once more before it goes out: where it then names another account, each download whose question still stands asks about that one.
  One that never asked, or already went out once, goes by the rule for any other: as whoever the browser says is signed in now.
  A yes to an account holds for the download for good, so a browser that stays silent at a later try of it isn't asked about again.
  A browser can't listen before Arroxy is back.
  So for 10 seconds after a start, a download of the extension's about to go out with its sign-in waits for that browser.
  Once it listens the download asks it anew, and asks the person if it is silent; where none comes in that time, the download goes out with what the last push left, unless a question of it stands.
  No browser says that its extension was removed, so what it pushed stays until the person removes it, and the site's options in Sign-ins and the extension's own settings say so.
  A download added in Arroxy itself or by an agent never asks the browser, and one tried again there asks only while the browser still listens.
  One tried again in a browser that can't read its own name from its disk is as one tried again in Arroxy.
  Each uses the cookies sent last, however old, until they expire or the site refuses them, so it may go out as an account the person has left since.
  What ends that is newer cookies, which the next download from that browser brings, or the person sending them again in the extension's settings, and a Stop there or removing the sign-in in Arroxy.
  Its wait for a new sign-in says what to press in the extension.
  Ruled out: an extension that has each press wait until it listens, which an older count of its downloads could end under the press, and which every press paid for;
  waiting until the browser is there, which would hold a download for days, and a push on each change of a cookie, which would tell Arroxy whenever the person uses the site;
  and ending these cookies once no extension has spoken for some weeks, since downloads added in Arroxy go on using them without it, and a sign-in that works would end for no reason a person can see.
- **`sign_in_use` says when a download goes out signed in: `needed` (the default), `better` or `always`;** each site's sign-in may pick its own (`use`), and its pick is refused where the site takes no sign-in.
  `needed` sends the account only for what the site shows to signed-in people.
  `better` also sends it when the offer says a signed-in account would get more (`signedInGives`, which a downloader sets only where the tool itself said so), and `always` from the first attempt.
  `better` goes only for the item of a link someone gave, never for a list's entries, a download a list added or a video opened to watch.
  Where `better` goes on signed in, the attempt is the top of the signed-in order under the account's pacing, and its failure leaves the signed-out offer standing.
  An offer made without the sign-in that says so is told by the notice `better_signed_in`, whatever the setting, on the first download of each site and kind of gain, since at some sites, such as Bilibili, it holds for nearly every one.
  It offers Get it signed in (the download made again, signed in once, which waits for a sign-in where the site has none) and Always for the site (sets its pick to `better`).
  A list says it once for all its downloads, with neither fix: `better` never reaches them, so a person who wants them signed in sets the site to Always.
  Why: an account spent on every download can be limited or banned, and a big list signed in is held to the account's look-ups an hour, so a better file is chosen, never assumed.
- The Browser source reads the browser through yt-dlp, one read serving every site (`signins.ts`, "The browser is read through yt-dlp").
- **The `browser` setting offers each browser profile yt-dlp would read as a pick,** to the core's own computer alone, named as its browser names it (`ytdlp.ts`, `profilesIn`), and looked for by Sign-ins in the background (`signins.ts`, "The browser profiles on this computer").
  Until its first look ends, however it ends, the record says its offer is `pending`, which every setting's record may say of what another module offers on it, and that end publishes the record, so a client says it is still looking rather than that no profile was found.
  Why: a person picks a profile by the name they gave it rather than typing a folder.
- **Inside the Flatpak, a browser read says what the sandbox must share.**
  The Flatpak ships sharing no browser's folder and no keyring. yt-dlp there is given the host's config folder as XDG_CONFIG_HOME (`HOST_XDG_CONFIG_HOME`, else `~/.config`), since the sandbox's is Arroxy's own under `~/.var/app`.
  A read that fails, or leaves out cookies it couldn't decrypt, is checked against `/.flatpak-info`:
  where yt-dlp found no cookies database and the sandbox lacks any folder yt-dlp would read the browser from, or, beside such a folder or for a read that found the store, the Secret Service keyring (`org.freedesktop.secrets`) where yt-dlp takes a Chrome-family browser's key from it, the notice is `browser_not_shared`, or `browser_keyring_not_shared` where the keyring is missing,
  with the folders to add in Flatseal and the `flatpak override --user` that shares them, then a restart.
  It names every such folder, since from inside the sandbox Arroxy can't see which holds the profile.
  Where no share can help, none is asked for.
  A read that found the store had its folder, so only the keyring can be missing; a browser shared that still fails, or that fails for any reason but finding no store with its keyring shared, is `browser_unreadable` with yt-dlp's reason.
  Inside the Flatpak each of them offers Explore beside Dismiss, and the record beside it a cookies.txt file.
  Which folders and keyring a browser needs, and where no share helps, is the yt-dlp adapter's to say (`linuxBrowserNeeds`), what the sandbox shares, `~/.var/app` included, and the override's form `@arroxy/os`'s (`flatpak.ts`), and the read (`browserReader`) returns what's missing.
  Why: only the user can share them; the keyring unlocks every secret saved in it, so the words say so before the user shares it, and are never shown where sharing it can't help.
- **Only a person at the core's own computer points Arroxy at its browser or a cookies file:** sets the `browser` or `cookies_file` setting, or a site's sign-in mode to `browser`; a paired device is refused `this_device_only`, naming the `arroxy` command to run on that computer, as for a tool's own file, and any device may unset any of them or turn a site's sign-in off.
  An AI agent over MCP is refused the browser in the same way, and a cookies file by a server's address (`\\server\share`), as on Windows a look at one signs in to that server.
  Why: the set of sites is open, so a leaked pairing token could otherwise make Arroxy fetch any site, a bank's included, with the computer's browser logins, or with any cookies.txt on the computer.
- Sign-ins raises "site signed in" from every source, only when it looks, and a sign-in's record never holds its cookies (`signins.ts`, "Sign-ins raises"; "Every site has a sign-in record").
- **Explore hands over its whole jar:** a push to the set of every sign-in (`where: {}`) replaces Explore's cookies (`signins.ts`, "Each source is one jar").
  The shell leaves out the cookies Chromium keeps for one top-level site (partitioned, CHIPS), which would otherwise reach every downloader of their host as ordinary ones.
  Electron's cookie API doesn't say which they are, so the shell reads them from the session's cookie database (`partitionedCookies.ts`), where a cookie that ends with the session isn't kept, and a database it can't read leaves the jar whole.
  On Windows, Chromium locks that database from the session's first use of its cookies until the app exits, so the shell reads it when the session opens and, while it is locked, takes that read less every cookie changed since: a cookie partitioned after the start passes as ordinary until the next start.
  A source signs a site in only while it holds one of the session cookies the site's rule names, since every visitor gets a site's other cookies; a site whose rule names none signs in on any of its cookies.
  Such a site's record says so (`maybeVisit`), and each client calls them the source's cookies, never a sign-in: downloads use them all the same, since they may be one.
  "Site signed in" rises only for a site whose working sign-in changed.
  The list of sign-ins shows the sites the user set: signed in, signed out by the site, or with a source, a use or a profile of its own, so signing out of a site with nothing else set takes it off once Explore holds none of its cookies; any site's record answers by its key.
  Its `every` lists every site Arroxy knows a sign-in for, the sites a rule names and those a write named, a download asked for or a profile of its own names, never every domain a jar holds.
  A sign-in's record offers Sign in (with another account once signed in, but not on cookies that may be a visit's alone) on the page the site's rule names, else its home, and Remove while Explore or the extension signed it in.
  Where the site's account spans more hosts than the site, Sign in with another account in Explore names them (`clear`, `account`: the contract's `signInParams`, whose comment says what each means), and the shell removes every cookie of them from Explore's session before it opens the page, then pushes, so the core's copy follows; a Browser or File sign-in is untouched.
  Removing a sign-in, or turning its own mode Off, drops the pushed sources' cookies for its hosts and leaves Explore a pending clear, shown on the record (`clearing`):
  until Explore pushes none of the site's cookies, each push of its keeps none of them and its report skips the site `cleared_here` with each of them by name, domain and path, and the shell removes them from Explore's session by name at each one's domain and path.
  The shell pushes on every cookie change, and right after it sends a removal or an Off itself.
  The global sign-in mode Off clears nothing.
  Every change to a jar holds one lock from its read to its store.
  Why: which cookies are a site's is decided once, in the core; the shell learns what to clear from its own push's answer, whichever client removed the sign-in, and keeps no state of its own; a crash before it clears only repeats the answer; a list of every tracker domain the user's browsing met would hide the sign-ins that matter, and so would a list of every site a rule names.
- **Explore's data is the user's to see and clear.**
  The jar reaches the core for every site, so a site with no rule, a bank, shows in no sign-ins list and only Explore can remove its cookies.
  Sign-ins › Explore's data (desktop app only: the CLI and MCP have no Explore) lists the session's cookies by site, names only, never a value, with Remove for a site or one cookie, and Clear Explore's data closes Explore's pages, removes cookies, storage and cache, and forgets the page the next start would open, so once the app has quit no file of Explore's names a site visited before.
  Both act on Explore's session in the shell; the core's copy follows through the push of the whole jar (see Explore hands over its whole jar; a push replaces the jar), which the shell sends at once after each removal rather than waiting out its spacing, so the core needs no verb of its own.
- **Signed out of, a site's cookies leave the disk** (`erase.ts`): the database overwrites what it deletes, and a sign-out, here, by Reset or in Explore, has them taken out of its log and the copies kept from before each update too.
  What is owed is kept in the data folder until it is done, file by file, so a crash or a full drive only puts it off.
  After the update from a version that only freed what it deleted, the database and its copies are written whole once (`VACUUM`), since cookies it freed may lie in the unused part of any page: the database as part of the update, since nothing can be saved meanwhile, and the copies behind the open window, each only ever replaced by a whole new one.
  Why: a freed page and an old copy keep what a person was told is gone, for whoever gets the disk or a backup of it.
  Ruled out: `VACUUM` at each sign-out, which writes the whole database again.
- **A sign-in's fix follows where the site's sign-in comes from.**
  Signing in at Explore changes only an Explore sign-in, so the fixes `sign_in`, `sign_in_other_account`, `get_access` and `confirm_at_site` carry a `source` (the contract's `FixSource`, whose comment says what it names).
  Sign-ins works it out (`fixSourceOf`: the source of the site's working or expired sign-in, else the one its mode reads first) and each client words it, the CLI included, so a Browser or File sign-in's fix says where to do it, such as "Confirm it's you at YouTube in Firefox (Work)", or, for a file, to sign in at a browser and export the file again.
  No client opens Explore for a fix of another source, and a terminal says what to do.
  A client words what follows by where the fix sits: on a failure's fix, which only a task an older core failed still has (`age_restricted`, `members_only`), the person's Retry of the task; on a hold's fix for a browser sign-in that Arroxy checks again by itself; nothing for Explore's or a file's hold.
  But where the person got access for the account it has, which nothing tells Arroxy, a client says to try again.
  Where a wait or a failure offers a sign-in though no account was tried, a person signed in there is offered another account's instead (`tasks.ts`, `signInAnew`): Retry or Try now goes on with the one there is.
  The tasks whose fix names a source are told again when the site's mode or the `browser` or `cookies_file` setting changes, and when its sign-in begins or stops working.
  The `user_agent` wait's fix stays Explore's whatever the source, since Sites holds a step on it exactly while its File or Browser sign-in has no user agent (see Each run gets a fresh copy of its sign-in).
  An `account_check` hold on a browser sign-in is asked again sooner than the hour (`sites.ts`, "An `account_check` hold on a browser sign-in").
  Why: a fix that opened Explore for a Browser or File sign-in would change nothing, and its task would wait out the hour.
- **Every sign-in prompt offers the ways in that need no Explore,** on a sign-in's record and on each hold or failure a sign-in lifts, but the `user_agent` wait (`tasks.ts`, `holdFixes`), and none for a site whose sign-in is Off (`signins.ts`, `offersOf`).
  One is a cookies.txt file: picked into the `cookies_file` setting while none is set or the site reads the one set, which it then replaces, else the site pointed at the one set; the other is the site's sign-in in Arroxy's window, which the app opens at the site's row in Sites and a client with no window names.
  A cookies file Settings refuses leaves the site's mode as it was: one edit carries both, and Settings' items are judged first (`front.ts`).
  Why: the CLI, the MCP adapter and a phone can't open Explore, and the core decides the offers so every client shows the same ones.
- **Each run gets a fresh copy of its sign-in,** scoped to the site's hosts, with the user agent its cookies came with when the source knows it, written in the data folder, readable only by the user and deleted after the run; a tool's write-back is discarded.
  A site's challenge, which an engine's error class marks as refusing the client rather than the account, holds a step whose sign-in carries no user agent, such as a cookies.txt file's, waiting for one that does (`user_agent`), whose fix is a source that knows it, and does so at once from an anonymous attempt rather than sending the sign-in to meet it too.
  An anonymous attempt meets a challenge first by trying once more as a browser inside its engine (yt-dlp's impersonation, gallery-dl's `browser`), and reports it only if that fails too; a signed-in attempt never does.
  A challenge Sites' own requests meet, at a share's hop or answering "still signed in?", is the client's too, and a client-bound error never asks "still signed in?".
  A site asking the signed-in account to confirm it's a person (Instagram's redirect to its challenge page), which an engine's error class marks as the account's check, holds the step for the person, who confirms at the site:
  the sign-in is kept, never asked "still signed in?" or switched from, and the hold lifts when the site's sign-in changes or after an hour, never on Try now (for a sign-in the browser gives, see `sites.ts`, "An `account_check` hold on a browser sign-in").
  Why: YouTube rotates sign-in cookies while one of its pages is open, which kills older copies, never the live sign-in, a Cloudflare clearance cookie works only with the user agent that earned it, and an account need not go out where the client alone was refused.
- A downloader step starts anonymous and goes out signed in only where the user or the site's rule chose that or an error says another identity may help, never while the site's sign-in is Off (`sites.ts`, "Who a step's attempt goes out as").
- Before any switch, a signed-in attempt's identity error asks the site whether its sign-in expired (`sites.ts`, "Still signed in?").

## Daemon

- The data folder, which holds the daemon's database, its lock, the discovery file, the sign-ins and the shell's Electron profile, is computed once in `@arroxy/os` and its location is frozen (`dataFolder.ts`, "The per-user data folder").
- **A record is read as one view, on a read-only connection:** every record a client reads (`get`, each page of `find`, `watch`, the add's report, `wait`) is read in one `snapshot` (`db.ts`): one transaction on one of a few read-only connections beside the writer, where every module's queries run unchanged.
  A write a read sets off, as Host recording a volume it came across, goes through `afterRead` (`db.ts`).
  Whether a share with no drive letter is there, and where a list's folder is now, a read waits 0.3 seconds at most to hear, then goes by what was last known (`host.ts`, `inRead`), and is made again where that proves wrong of a share: the connections are few, so reads waiting on one silent share would hold up every other record.
  Tasks sends an event only once the write it tells of commits, so the read it wakes finds the change, and keeps what a read worked out only when that read's view holds the task's last change.
  Why: a record is built from many queries, and read while a write lands it would mix the two, such as a list's question that reads as pending again after List more; on the writer, a read that waits on a slow drive would hold every write.
- **Every client that runs from the app's install finds the daemon through one `connect()`** in the `client` package: the shell, the CLI, the MCP adapter and the extension's native messaging host.
  On a computer, when no daemon proves itself, `connect()` has one started (see Lifetime), and the daemon's lock decides which one lives; on a server it reports that none runs.
  Why: only the lock knows whether a daemon lives, so no caller handles the race.
- A browser loads only the `client` package's root (`session.ts`, "The `client` package has a browser-safe root").
- **A daemon from an older app version is stale:** on a computer, `connect()`, and no other client, stops it, in any state and whatever its contract version, and has its own started; a newer daemon is left alone.
  On a server `connect()` only reports which side is older.
  The shell runs `connect()` before it asks for Electron's single-instance lock, so a newer app stops an older one, whose `stop` ends its app, and takes the lock.
  Why: a package manager's upgrade would otherwise leave old code running until logout, an older app still running is stopped by the same rule with no hand-off of its own, and two installs side by side, such as a tar.gz beside an AppImage, never stop each other in turn.
- **A daemon whose own files are gone is stale too:** when a client meets a daemon whose entry script no longer exists, it answers that it is stopping and drains, so `connect()` waits for it to let go and has its own started.
  Why: after the Windows portable's app is killed its launcher deletes the folder the daemon runs from, which then can't load what it needs later nor read its feed; only the daemon can tell its own files are gone, and a client that adopted it would leave it running broken.
  A client that meets it before its files go adopts it; the next hello, from its window or another client, finds them gone.
- **The daemon owns its uniqueness:** before anything else it takes its data folder's lock (`lock.ts`), and exits if another daemon holds it; a data folder on a network share (`host.ts`, "Whether `folder` is on a network share"), whose file locks SQLite can't trust, fails the start before it takes the lock, with its own code.
  Why: two daemons never share a database.
- **The discovery file**, readable only by the user, holds only a format number, the socket or pipe, the PID and its start time, the per-start ID and the token, rotated at each start; the daemon writes it only once it listens, to a temporary file renamed into place.
  Whether the PID is still that daemon has one check, in `@arroxy/os`, which the core and the `client` package share (`processes.ts`, "Whether `pid` is still the daemon").
  Versions and state come from the handshake.
  Its location and fields are frozen like the handshake's frames (Contract and handshake, "Every connection opens with a frozen handshake").
  A client trusts it only once the handshake shows the daemon it names.
  Why: a client that reads the file finds the daemon listening, a newer client reads what an older daemon wrote, and a dead daemon's file is never trusted on its own (`docs/adr/0003-frozen-handshake-one-contract-number.md`).
- **Startup state:** while starting or migrating, and after a failed boot, the daemon stays up and reports its state through the handshake instead of exiting; while it drains it reports stopping and opens no session, until it lets go of the data folder.
  It says it is ready once what a crash or a Quit cut short is finished: deliveries, a rework's replacements, removals and cancels.
  The downloads that wait get in line behind that, one after the other (`tasks.ts`, `resumeAll`), so ready never means that each had its first offer; one not reached yet waits for its turn, counts as going on for Sleep when done, and takes a press at once.
  Why: the more downloads wait, the longer that takes, and nobody waits for it to see or change anything.
  Ruled out: reading each waiting download from the database only once a slot is free, which would move the turns' order and every hold there; reopened if getting them in line is itself too much work.
  Before it drains, it tells the sessions it has: the queue's record says stopping and every watch ends, one of the queue once it sent that record, and the daemon waits at most a second for the clients to take it before it closes their sessions.
  A watch ends by itself only then, so a client reads its end as the core stopping: a window shows it stopping, then stopped with how to start it once nothing answers, and the CLI's wait and watch say it was stopped, rather than lost: the close itself carries no reason on any transport, and a core that drains faster than a client dials again is never seen stopping.
  The app's own window goes on saying stopping while an update installs, since the app opens again by itself.
  A browser's window, which no app of its own starts a core for, says no core is running, and how to start one, when none answers before its first session, rather than that one is starting: nothing would start it; it keeps trying and connects once one answers.
  A client that would start a daemon and finds one draining waits for it to let go, then starts one; a drain that still holds the folder after a minute is hung, as below.
  A failed boot names what failed: a database newer than its build, a failed migration, an upgrade that found too little room, with how much more it needs, a damaged database, one another program still holds after a few seconds' wait, which never stops the daemon answering, a data folder it can't write, or else the failure's own cause.
  A start that fails before the daemon listens, such as a data folder it can't make or a damaged install, exits with code 4 and a lifecycle line naming the same codes, which the app shows; the app starts no other daemon until the user asks.
  The same holds once a daemon the app had a session with, or whose endpoint the app's connect found dead, ended without draining, or no longer answers while its data folder can't be read to tell how it went: the app says it stopped unexpectedly and offers Restart.
  A start of the app's own that says nothing for a handshake's time and never takes the lock is ended, since no Force stop could find it.
  An app the OS translates from another processor's code, as Rosetta does an x64 app on an Apple Silicon Mac, gives that start a minute, since a translated start, its first above all, can be slower than a handshake's time.
  So does an app that started hidden, as at a login: everything starts at once then, a core can take longer than a handshake's time to say its first word, and an error would come up before a person who asked for nothing.
  One a person opened keeps the handshake's time, as does their Restart, since until the start settles the app shows no window and no tray icon.
  A translated app's minute (`startSeconds`, `handshake.ts`) is also how long a translated client waits for a daemon's hello, session or silence on a session, and how long a translated daemon lets a connection take to finish its handshake.
  The rule is owned there, and each process reads whether it is translated from the OS (`runsTranslated`), so a client and its daemon agree.
  The window asks the shell (`ShellBridge.translated`), since a page can't ask the OS; a phone's web app keeps the handshake's time, since a phone pairs long after a first start.
  It reads Rosetta on a Mac and the emulation of an x64 app on Windows on Arm (the machine's architecture in the registry, since the process sees only its own).
  A daemon that holds the lock but never proves itself is hung, and only the user's Force stop, in the app or the CLI, kills it: the discovery file's PID, only while it is still that daemon (see The discovery file), or the app's own start that holds the folder, which says so in a lifecycle line as it takes the lock, before it writes its discovery file.
  A daemon that finds the lock held exits with code 3; `connect()` then proves the one that holds it and reports it hung, as above, if none proves itself in time (`connect.ts`, "The hello of the daemon a start left running").
  Why: a start failure that repeats on every start otherwise becomes a restart loop the user can't see.
- A database another program holds for more than 5 s shows in the core's record as `database_held` (`db.ts`, "How long a statement waits").
- **A session is answered once its opening is written:** what the opening changes on its device, its app's locale and a person's window starting first start, is read without a write and written only when it changes, and the `session` frame comes after that write.
  So a session's first read of its device has its own opening, and an edit at that revision is made.
  While another program holds the database, only a session whose opening changes the device waits, such as a window's first open on a device or one after its OS locale changed; every other session is answered at once.
  One that waits is answered anyway once a handshake's time passes, its write going on, so it can show `database_held` rather than wait without a word.
  Why: answered before the write, a window's first edit of its device could be refused as changed since it was read; answered after a write every opening made, a hold kept every new session from opening.
- **A core that sends nothing for a start's time ends the session,** failing its calls `not_answering` (`session.ts`, `rpcOver`).
  A translated client waits `startSeconds`' minute for it, since a translated core's first calls can stall as its start can.
  Each client then takes its path for a session that ended: the app says hello again and, once that hello's own wait passes, asks Force stop or Quit, 20 to 25 s into the hang (more than a minute more translated); the window shows its startup screen with that question's answers and has no Force stop of its own, and the CLI says the core doesn't answer.
  From outside, a core that is only slow, as at a first start while antivirus reads each new file, looks the same as a hung one: so the app's question closes by itself once that core answers again, unless it says it is stopping, as one stuck in its drain does, which only Force stop ends.
  The app then goes on as at its start, replacing only an older app's core, but starts none where none runs: a core that was only slow needs no answer, and none is taken for the user's.
  Why: one owner of "is the core hung?", and no client waits forever on a hung core.
  A core stalled over that time by something slow but not stuck reads as hung, as a slow start does; so does a link that takes over that time to carry one whole frame, since only a whole frame counts, which a remote transport must weigh.
- **Lifetime:** on a computer, only the app starts the daemon: a client that finds none, and start at login, open the app as a user would, starting in the tray where the OS shows one.
  On macOS a client running on the app's own binary first takes a download's quarantine off that bundle, and only that bundle, so macOS's question whether to open an app downloaded from the internet doesn't hold a hidden start unseen, and where it can't,
  the start's failure says macOS asks (`quarantined`): the bundle's code is already running, and Apple checked it when it notarized it (`node/connect.ts`, `clearOwnQuarantine`).
  Quit, and `stop` from any client, drain the daemon and end the app, even a stop that lands while the app is still opening its first session, which the app tells from a crash by the discovery file a clean stop removes; closing the window leaves the app in the tray while close to tray is on, its default, and the OS shows a tray, and is Quit otherwise.
  The OS ending the session is Quit without its question, which the app holds until the daemon has drained where the OS lets it wait (`sessionEnd.ts`, "The OS ending the session is Quit").
  The CLI's top-level help (`arroxy --help`, bare `arroxy`) only looks, unlike every command the core serves, a command's own help included: it waits for a core that is starting, and with none says how to start one at once, with the commands it lacks, since an app's start takes a minute under Rosetta and the top level can answer without one.
  A core from an older app is still replaced by that help, as by every client, so help never answers from a stale one.
  On a server, whatever runs the daemon starts it, and `stop`, SIGTERM or SIGINT drains it, as they do on a computer.
  A known limit there: Node 24.15, the oldest it runs on, brings an SQLite (3.51) with which a download can't be removed once a drive has damaged the few words of its offer that an index holds (`migrations/offers-words.ts`); Node 24.16 and the app bring a newer one, which removes it.
  A drained daemon exits 0, or ends itself by SIGKILL when a request the OS never answers still holds it after a grace (`exit.ts`), so a supervisor sees it killed, never a hang, and should count that as a clean stop (systemd's `SuccessExitStatus=SIGKILL`);
  in a container it runs under an init, such as Docker's `--init`, since the kernel drops a SIGKILL a namespace's first process sends itself.
  The daemon never exits by itself (one whose files are gone drains when a client meets it, above), and draining kills what still runs after a short grace, since a killed download resumes.
  Why: every daemon on a computer has a Quit the user can reach, and runs with the app's identity, environment and folder permissions, whichever client needed it (`docs/adr/0001-one-daemon-per-user.md`).
- **Start at login applies only where a login can start this app again,** as one function in `@arroxy/os` (`loginUnsupported`) decides from the install and the data folder: never from a checkout, a Mac app on its disk image or translocated, a Flatpak or a Snap, or a data folder other than the user's own.
  The app applies the setting by that answer, and the core puts the same answer's reason on the setting's record (`unsupported`), so every client says why the setting does nothing here.
  Where the person switched Arroxy off in the system's own settings, it stays off, and the app's window says so under the switch with where it goes on again, as the shell reads it from the system (`loginSwitchedOff`); the core can't tell, so the CLI and MCP don't say it.
  Why: the setting is the core's and any client sets it, but only the install can say whether a login will start it, and a setting that silently does nothing breaks every surface's promise to say why.
- **An AppImage adds its own app-menu entry,** by the core's `app_menu_entry` setting, on by default: the app writes `<APP_ID>.desktop` and its icon into the user's XDG data folder (`menuEntry.ts`), so the desktop lists Arroxy and heads its notifications with its name and icon, which it finds by the entry the notifications' `desktop-entry` hint names.
  Only an AppImage, as `appMenuUnsupported` in `@arroxy/os` decides, and only on the user's own data folder, since a second Arroxy beside it would set the one entry by a setting of its own; the core puts the same answer on the setting's record, and Settings shows the switch only there.
  The app writes and removes only an entry it marked (`X-Arroxy-Written`) or its install script wrote, and the icon under its own id, so it never touches the user's entry or another integration's; where another integration's entry already starts this AppImage, the app's is `NoDisplay`, so the menu lists it once while the hint still finds it.
  A start rewrites the entry only where it no longer starts this AppImage, as after an update that renames the file, so what a person changed in it stays till then, and `TryExec` names the file, so a desktop hides the entry of a deleted AppImage, which can't remove it.
  Why: a package or an installer brings its entry, but a bare AppImage has none, and integrations that add one (AppImageLauncher, Gear Lever) are the user's choice, which the app must not duplicate or undo.
- **A browser's extension reaches the core through the browser host** (`packages/browser-host`), a small program the browser starts and ends, and a client of the app's own install like the CLI.
  It carries the contract's calls in the envelope `browserHost.ts` of the contract freezes, and holds no rule of what an extension may ask, which is the core's (Security, "The browser extension does only what is named").
  It starts Arroxy only on a message a person's press sends, and otherwise only looks: it never sends `stop` or `update`, so looking never replaces an older core.
  The app tells each browser where the host is, by the core's `browser_extension` setting, on by default (`packages/shell/src/browsers.ts`); where each browser looks is one table (`packages/os/src/browsers.ts`).
  Only a browser that has run here is told, only the extensions whose ids the build names may start the host, and off, no file and no registry key of it is left.
  The setting's record says which browsers here can have the extension and where each adds it from (`extension`, `packages/core/src/extensionOffer.ts`), by what their folders show: a browser that never ran isn't named.
  In Arroxy's own Flatpak, which shares no browser's folder, each is named as unsure with what the person has to share first, and the words say what that gives away: a program in the sandbox could then have that browser start one outside it.
  `canAdd` on it says that a browser here could be given the extension now and would find Arroxy: the window's sidebar and the tip go by it alone, so neither sends a person to what can't work, nor asks one who didn't look for it to open Arroxy's sandbox.
  The app opens a store's page in the browser the person pressed where the system lets it pick one (`packages/shell/src/storePage.ts`), by an address of its own table: the window names only the browser.
  A store counts only while this build has its page and the extension's id there, both in one table (`storeListings`), and the tools manifest names it (`extensionStores`; Subprocesses and files, "The tools manifest says of the browser extension").
  Edge's entry there is Google's page, which it adds an extension from too, and the record says that it first asks to allow another store (`otherStore`); `edge` in the manifest turns that on.
  A browser that can't have it yet though it could, Edge till then and Opera, stands locked with a vote.
  While none does, the record has none of it, and the window shows nothing of the extension, the setting, the sidebar's entry and the tip included.
  Why: extension and app update apart, and a host from the app's install always fits its core, so only the envelope has to stay as it is.
  Ruled out: the extension speaking the core's protocol itself, which would tie each release of one to the other's, and a port on this computer, which any page and any account could try.
- **In the app, the daemon runs on Electron's own binary as Node** (`ELECTRON_RUN_AS_NODE=1`, with the `runAsNode` fuse on), started detached with a fixed environment, never its caller's (`environment.ts`, "A daemon's environment");
  the CLI shim and yt-dlp's JS runtime use the same binary the same way. yt-dlp fails YouTube's challenge on any stderr from that runtime, so Electron in Node mode must print none;
  on macOS it prints a code-signing error when its parent process has already exited, so the runtime is always started by a live parent, as yt-dlp starts it.
  Why: the app ships no second runtime, `utilityProcess` dies with the app, and the daemon behaves the same whatever started the app.
- **Usage reports go only where the daemon is told:**
  the app and the server image pass `--reports-url` (and `--feedback-url`), the app only as a build that was given them, and the server image `--channel` (how this install came, `server` for the image), which a daemon given none takes from which package it is (`reports.ts`, `installChannel`);
  a daemon given no URL, as in development, tests, source runs and a fork's build, sends nothing and asks nothing.
  The source names no address: a release's build takes both from its repository's Actions variables, which a fork doesn't inherit (`config.ts`, `reportingFor`), and one given none builds all the same;
  the release gate refuses this repository's own packages without them (`scripts/gate/carried.ts`).
  Why: addresses in the source sent the reports and feedback of a fork's users to Arroxy's makers.
  Ruled out: telling a fork by its update feed, since a fork that puts its own address in `RELEASE_FEED` still passes as the shipping one.
  The `usage_reports` setting is the user's answer to one question and ships unset;
  what unset means comes from the places the OS names (`consent.ts`, "Three verdicts"), and when it is asked is in What Arroxy asks by itself.
  What goes out is named in those words and nowhere else: the heartbeat, each tool setup, what was used that day, and, once a UTC day has ended, how often each downloader answered each site and with what (`reports.ts`, `answerQuery`), and how those answers fell by whether yt-dlp asked for YouTube's site proof and was given one (`proofQuery`):
  the site, the downloader and its tool's version, the identity, the answer and a bucket of how many times, never a link, an item, an account, a platform or a language.
  A site with a rule goes by its key, any other by its main domain by the public suffix list, so a name in a subdomain never leaves, and a host no public site can be (one label, an IP address, a port of its own, `.local`, `.lan`, `.internal`, `.home.arpa`, `.onion`) as `private`; a day's forty most used answers are hits of their own and the rest one `more`.
  The site proofs go in hits of their own, with the site, the answer and the bucket alone, and only from a turn that could ask.
  Why: as a field of the answers' hits they would split one answer into two, and every count of answers would mean something else from that version on.
  Why the answers' form: the collector counts install-days, so one heavy user can't bend a site's numbers, and a reader that broke for everyone shows the next day as `ok` falling and `unreadable` rising for one tool version.
  What was used goes as usage marks, each at most once a day in a hit of its own, true or absent (`uses.ts`, which holds the one list of them).
  A mark is a way in, a feature, a changed setting's or default's name, an agent app, what sort of thing a finished download made, the type of a file it made, or the sort of cause one failed for;
  or it is one of the buttons that end the first start and answer the import, or what came of Arroxy's asks for a star and for feedback in a person's own window.
  A mark's hit carries its name, its day and what let it go out, never the version or anything else two marks could be matched by, and a name that could hold the user's own word goes under a fixed one (`site_key`).
  A file's type is a mark only off a fixed list of well-known endings (`fileTypes.ts`), and any other is `other`, since an ending can be a site's or a person's own words.
  The core makes the marks from the calls it answers and the downloads that finish or fail, so no client counts anything; a client only says what the core can't see (`AddFacts.from`, a device's `opened`, the agent app's name in the session frame).
  A setting, look or default that came over from old Arroxy counts as changed only once it differs from what came: Host's record of the import keeps each one's fingerprint, never its value (`uses.ts`, `broughtBy`).
  Ruled out: how often a thing was used, or one hit that lists a day's marks, since either can tell one install from the rest.
  A yes covers only what its words named, so the words have a number, which is kept with the answer, and each mark says from which words on it goes (`consent.ts`, `WORDS`): new words need no migration.
  Until a person who allowed 1.0's reports answers the words that name what was used, the earlier reports go on and the marks wait.
  For what later words added nobody is asked or told again: in a place that asks, a yes to the words before them sends none of those marks, nor what they are a share of, so the shares stay true.
  The core is built with the list of places that ask, and the signed tools manifest's `consentRegions` adds to it and never takes from it (`scripts/tools/previous.ts`, `consentAddingOnly`).
  What a report carries and what the collector keeps are `reports.ts`'s.
  Why: no environment variable or default URL can make a test or a developer's daemon report, and the decision is the core's so every client shows the same question.
- **The diagnostics record is what a person sends to get help,** served by `get` (the contract's `DiagnosticsRecord`, whose comment says what it holds); Host's recent tool setups (`host.ts`, `SETUP_LINES`) carry their raw text only here and never in a usage report.
  The whole record leaves with who the person is and a tool's secrets left out (`host.ts`, `redact`), and never carries a task's title, link, file name or folder.
  It says how the last downloads went (`recentDownloads.ts`): how each ended, which downloaders tried, and the choices set with the layer of each, a choice's value only where it can't hold a person's words.
  A site is named there only by a rule's key or by its main domain on the list of sites the downloaders name themselves (`known-sites.json`); any other host may be someone's own server, so its row names none.
  Why: a report says what went wrong in a sentence, its reader can't ask back, and without the rows can't tell which download it means.
  Clients' recent crashes reach it through its one write, `edit`'s `crash` (`crashes.ts`):
  an error's text is free, so the core replaces every quoted string, link and path-like word in it before keeping it,
  and keeps of a stack's frames their function, path and position, without the address before the path.
  Every window's Copy diagnostics copies it; the desktop app's adds its own lines when no core answers.
  Why: the setup log old Arroxy kept in a file is the core's to tell every client.
- **The log is one small file and the full one before it** (`log.ts`, over `sizedLog.ts`), `logs/arroxy.log` in the data folder, which clients read as the diagnostics' `log`.
  A failure is told as its task ends, as a list adds an entry already failed, or as a notice says what an extra or a rework failed with; a hold as its step gets it; so a new failure or hold shows with nothing to add, and only the holds of normal running are listed, to be left out.
  A site that closes, stays closed after a try, or opens again adds a line each time, since when it did is what the reader is after.
  `log.ts` alone decides what a line holds: a param stays only where its type has no room for words, or where it is a time, one of Arroxy's tools or a known site.
  Settings' Logs shows it, read once as the page opens by a `get` of that field alone, which is what marks the page as used.
  A report's form names the log's sites too (the feedback record's `sites`).
  Telling it never waits for the disk and never fails, since it is told of a full disk and of a drive that gives no answer.
  Why not a table: every later version would have to read it, and a person can open, post or delete a file without Arroxy.
  The core's own log lines hold what sites and tools said, so they stand apart and no client reads them: on stderr, or for the app's daemon in `core.log`, which keeps to the same size (`packages/core/src/daemon.ts`, `logged`).
- **Feedback is one ref, `feedback`, which the core writes to its own address:** the daemon's `--feedback-url` names the maintainers' intake, as `--reports-url` names the collector, and a core given none, as in development, tests, source runs and a fork's build, has no feedback: `get` on the ref answers absent and `edit` skips it as `not_found`.
  `get` is what a report carries beside the person's words (the contract's `FeedbackRecord`, whose comment says what it holds), its diagnostics with the newest 50 lines of the log's last week alone and less each tool's download progress; `edit`'s patch is the send (the contract's `FeedbackSend`, whose comment says what each field means).
  The record offers the send as an action, `send_report`, whose slots take the words, the contact, `false` for no diagnostics and the screenshots, so the window, the CLI and an agent all send its call filled and none composes the patch or picks its revision.
  The send (`feedback.ts`) runs once `edit`'s lock is released: a slow route holds no other write.
  A report carries the diagnostics unless its patch says `false`, so a client that names nothing sends them and the window's tick starts on.
  The app, the machine and the language leave with every report, so any client that sends feedback names the revision of what it showed, as the item's `revision` or, as `send_report`'s call does, in `diagnostics`.
  **What was shown is what goes:** the core keeps the last records it answered in memory and sends the one named, whatever changed since; one it no longer has, as after a restart, is skipped as `changed_since`, so no report sends what the person didn't see.
  Why not hold a send to the current record: each download that ends changes it, so on a busy queue a person who takes a minute to write would be refused again and again.
  `about` in the ref names the download a report is about, whose row then comes first however old it is; one that is gone gives the ordinary record.
  A client that shows nothing, such as a vote, names none and sends the current line.
  **A link goes only on the person's own yes.** The record's `links` holds each of those downloads with its link as it would go, and a second action, `send_report_with_links`, sends them.
  A send names the downloads the person said yes to twice, as what goes (`links`) and as their yes (`linksOk`); one whose yes doesn't cover its links is skipped as `links_unconfirmed` and sends nothing, and a send that names none carries none, the opposite of the diagnostics.
  The window asks after Send, with neither answer picked beforehand; the CLI asks in a terminal and otherwise sends none unless `--links` names them; the MCP adapter asks the person itself where the host shows forms, and drops a yes the agent wrote there.
  Why: a link says what a person watched, so sending it is their decision each time, and an agent or a script that fills every slot must not make it for them.
  What goes is only what is known to be harmless (`reportLink.ts`): the shortest link a site's rule says names the item or an account's page, on a known site without a rule a page whose address is a title of four words or more after sections Arroxy knows, and otherwise the site alone.
  A search, a person's own page such as their saved posts, a share link and a file host's are the site alone everywhere.
  Why not cut out what looks like a key: a password or a share key can look like any word, and a host may be someone's own server.
  The core keeps the contact the last report that went carried, shows it in the record (`contact`) and clears it when a report goes with none unless the send says `keepContact` (a vote, which carries nothing of the person), so every client's form opens with it; a dry run and a send that didn't go change nothing.
  It ends `sent` with a `feedback_sent` notice carrying the report's id, a UUID the core made and shows once, or as one skip, `feedback_not_sent`, whatever the cause.
  Why: every client reaches it through the contract, and the CLI and MCP send feedback as the window does.
- **A vote is one write, `vote`, which the core sends through its feedback address and remembers:** `{kind: "feature", id}` for a coming feature, `{kind: "language", code}` for a language Arroxy has no words for (the contract's `VoteSend`, whose comment says what each means).
  The core words it as a feedback send of its id or code alone (`I want this: library`, `I want this language: pl`), with no diagnostics and no links, keeping the person's contact, and keeps that it went (`feedback.ts`), which the `vote` record shows every client, so a second vote for the same sends nothing.
  It counts a language by its language and script, and skips one Arroxy has words for, by the rule that picks the language shown (Languages), as `language_shipped`; `votes.ts` holds that rule, which language a person lacks and which votes are on their way, so a second vote for the same while the first is on its way sends nothing.
  Asking before a vote goes is the window's (What Arroxy asks by itself); in the CLI and MCP, running the command is the yes.
  Why: votes composed in a window reached neither the CLI nor an agent, showed as sent only on the device that sent them, and left each client to decide which language is missing.
  Ruled out: a write for language requests alone, which keeps two vote paths, and moving the ask-first setting into the core.
- **Feedback screenshots:** a send carries up to 3, each a base64 WebP of at most 2,000,000 bytes and 2560 pixels on its long side; the `feedback` record says all three limits, so no client keeps its own copy.
  The core alone decides what is a screenshot (`webp.ts`), and refuses one it doesn't take as an invalid patch naming the image's place; the CLI and agents send what they like, so the renderer's resize is a courtesy, not the rule.
  When the intake stores fewer screenshots than a send posted (`feedback.ts`), the report's notices add `feedback_sent_without_images` with the count not stored.
  A client makes its own pictures:
  the renderer draws every one again as WebP under the limits, so no original bytes or metadata leave, and its window capture comes from the shell (`captureWindow`:
  the app window's own page as PNG, in memory, never the screen), asked for as the form opens so the picture shows the window as it was before the form, and dropped, from the draft too, when the form closes;
  the CLI takes WebP files with `--attach`.

## Contract and handshake

- **Every connection opens with a frozen handshake, before `effect/rpc` starts:** the mutual proof (see Security), then `hello` with each side's versions and capability flags and the daemon's identity, state (starting, migrating, ready, failed with its reason, or stopping) and the update it has available.
  A failed state's reason is one coded piece nested in its params, `{code, params, message}`, as the contract's other reasons are, so its message shows even for a boot failure code a client doesn't know.
  The client then opens a session, which needs a ready daemon and matching contract versions, or sends `stop` or `update`, which work in every state.
  These frames and the discovery file never change shape: fields are only added and never reused, readers ignore unknown ones, the daemon answers an unknown frame with `unsupported`, and a test pins their bytes.
  Before its proof a client may send only a few unknown frames and 64 KB in all, past which the daemon closes the connection (`handshake.ts` in the core).
  Why: `docs/adr/0003-frozen-handshake-one-contract-number.md`; the same instability of `effect/rpc` is why the workspace pins Effect's minor and treats each minor bump as a migration.
- **One integer contract version, matched exactly:**
  separate from the app version and bumped only by a breaking change, which the contract-change check (`scripts/contract-check.ts`, in the gate) enforces from release 1 on, against the contract the last release served, saved when it was cut, so what it turned off (areas, below) may still change;
  until then the contract changes freely and release 1 ships version 1;
  on a mismatch no session opens and the client says which side is older.
  It covers `effect/rpc`'s own packing of calls and replies too, whose bytes a test pins as it pins the handshake's, so an Effect upgrade that changes them fails until the version is bumped.
  Additions don't bump it, and every field added after release 1 to what the core sends is optional, which the contract-change check enforces.
  Payloads cross `effect/rpc` as JSON, which the front decodes strictly (`codec.ts`, "the front's input codec"); a client whose own schema accepts a value it refused knows the core is older and turns either into the update offer, as it does where a capability flag is missing.
  `managedBy` batches follow the same rule, and a fixture batch from each release joins the tests.
  A client decodes what the core sends with the contract's lenient codec (`codec.ts`, "the client's read codec").
  A client sends only what the user chose, leaving every default to the core.
  Why:
  an older daemon never drops a user's wish without a word, and `effect/rpc`'s own decoding runs before any handler and could neither name a path nor answer `unsupported`;
  the clients that call `connect()` ship with the daemon, so an exact match costs them nothing, and a client that updates on its own, the browser extension, speaks through the browser host, which ships with the daemon and serves a window of versions (Daemon).
- **The contract is eight calls over refs:** `plan`, `add`, `edit`, `remove`, `get`, `find`, `wait`, `watch`.
  A ref names one record by its key, or a set of one record type by `where`, under the same tag: a task, an add, the queue (with the core's status), an entry, an item, a result, a profile, a profile group, the user's defaults (global or for a library type), a setting, a sign-in or a device (see Choices, profiles and settings; removing a paired device revokes its token).
  `get` takes one record's ref, a missing one read as absent (`records.ts`, "`get` of a ref that names nothing"); the other calls take either, and every count they answer carries the ref of its records.
  `get` returns one record with its state, which carries only that state's fields (an unended task's wait and question, an ended one's end time, a failed one's failure), its decision, resolved choices (as `plan` returns them), notices and the actions that apply now;
  an entry's record also carries its item's result state for the kind and parts its decision records, so a `find` grouped by catalog field answers completeness (see Library types).
  A writable record's spec is its patch less the one-time intents (`writes.ts`, "Every record a user can write").
  `find` pages such records, with only the fields a call names when it names them, and for an export each record as the edit item that recreates it (`calls.ts`, `export`), by add, origin, item, number, text, client, state, code, cause, who moves it next, catalog fields or time added, with `groupBy`.
  Times cross the wire as RFC 3339. Why: a feature adds fields, not calls; and a set is never another kind of thing than its members, so a bulk edit is an ordinary edit (`docs/adr/0008-few-calls-verbs-are-edits.md`).
- **`edit` takes a batch of `{ref, patch, revision}`:** a call is refused whole, among other cases, for a patch that fails the schema, naming each bad path and its allowed values, a field or method the core doesn't know, and an `atomic` call that names a ref twice or holds a feedback send, whose check would run twice.
  One the core knows but hasn't built is `not_built`, never `unsupported`: a refusal naming its path in `add` (a file on disk as an input, for one, in its own code, `file_not_built`, which says to give a link) and for call-level fields, a code per ref in `edit` and per choice in `plan`, which refuses an add's file input as `add` does, so no setting is stored and ignored.
  A patch for a missing key is reported `not_found` for that ref, naming the nearest keys, unless it says `new` or comes in a `managedBy` batch.
  A valid patch applies what it can and reports, per ref, what changed, how many tasks and adds it reaches, notices with actions, and a code for each change it didn't make, such as because its step had started.
  `dryRun` changes nothing and asks no site, and returns each item's revision to send.
  An item's `revision` is the one its record was read at;
  a stale one leaves that item unapplied, reported per ref as changed since it was read, unless the call says `atomic`, as the apply of a reviewed dry run does, when a stale item refuses the whole call, naming each record that changed, and every task its refs name is held from its check to its writes, parents before their lists' tasks, so no engine change splits it.
  An `atomic` call whose add's Download would be left out as already in Downloads, judged with the choices its earlier items write, writes none of its items: the add reports why, the others are unchanged, so a switch sent with that Download (Download this video) never stands without it, and its Download again is the same call again.
  A revision counts changes to what a user can write and a task's ending or restart, never progress, holds or details filled in.
  An item's moves with each thing a person writes of it, following it, taking it out and putting it back, never with a catalog field its site filled in.
  A result's revision also moves when one of its files is found at another place, and says where its files are while one is offline or not found, so a call made before the move, or while a file was missing, is refused once it is found.
  Why: a reviewed change lands only as reviewed, no client offers an update for what no release has built, Cancel on 30 selected tasks cancels the 29 still running when another device ended one, no client believes a change was made that wasn't, and progress never makes a button stale.
- **A release serves the areas it turns on:** an area is a part of Arroxy a release can turn off whole, and `@arroxy/contract/areas` lists the refs, choices, single values of a choice, built-in profiles, settings, fields, group keys, actions, codes and single values of any other enum each owns.
  A core started as a user's turns off the release's set; dev and test cores turn every area on, except the dev `released` scenario's.
  The served schema leaves out what an off area owns, so no CLI command names it and MCP's `describe`, which answers from the release's set with no core, lists none of it.
  The schema record names the off areas, so a client hides a control that calls no ref of its own, such as Explore's view switch.
  The core refuses a call that names anything an off area owns as `not_built`, at its path, and leaves its choices and actions out of every answer and event.
  What an area keeps is stored whether it is on or off: a layer that sets an off choice or value gives nothing for it, as if it didn't set it, so a database written with an area on opens with it off, losing nothing and showing nothing of it, and what lies beneath decides.
  A device or a site that holds an off profile likewise reads as having the one a new device has, or none.
  Why: work for a later release lands before it ships without reaching users, turning an area on is a one-line change with no migration, and every client hides the same parts because the core decides.
  Ruled out: a build-time flag, which leaves the release's set untested in dev builds and puts release policy in every package's build; and a core setting with no screen, which any client can find, and which `describe`, answering with no core, can't read.
- **An action is a code and one call, with its arguments and the `revision` of the record it was read from:** a view's button, or a notice's or failure's fix.
  Each client writes its own label; buttons, CLI commands and MCP tools keep their own verbs and send the matching action's call, and none builds a patch for a verb.
  A client forwards the call unread, as the core wrote it, filling only the slots it names (the contract's `Action` and `Slot`, whose comments say what each field means), and may add the call-level `noDelete`.
  `noDelete` on an `edit`, `remove` or `add` refuses the whole call as `would_delete`, naming each path, when any part of it deletes something that can't come back; it is no confirmation, and any client may send it.
  An `add` deletes where its sort makes an input a remake of a result in place, which sends the old file to the trash, and an `edit` where it runs such a remake again, as a Retry does.
  A listed remake names its result at the `revision` the result was read at, and an `add` whose result has moved past it is skipped `changed_since`, so a host that sends the same remake twice remakes the file once.
  While a remake of a result hasn't ended, the result's record lists the actions that remake it `unavailable: being_made`, and tells its watchers when it ends, so a client that honors it queues no second remake; a copy is still offered. The core refuses it too, whatever the client honors:
  an add of a remake of a result while another remake of it hasn't ended is refused `remake_underway`, in the transaction that checks and moves the result's revision, so two adds landing together can't both pass.
  A call built from a record read before an added remake began is refused `changed_since` first; one built after it, or with no revision, is refused `remake_underway`.
  So is a Retry or Start over of an ended remake while another remake of its result hasn't ended: it is judged when it is checked and again in the write that starts the next epoch, which writes nothing when another remake began meanwhile, so the task stays ended with the files that restart had cleared gone, it moves no revision of the result,
  and the edit is refused `remake_underway` too: the whole ref, or the Retry or Start over alone beside a choice it already wrote.
  The remake's own Retry, Check again and Download again, and each fix of its failure that runs it again, are listed `unavailable: being_made` meanwhile, as the result's remakes are, and its watchers hear when another remake of the result begins or ends.
  A set's Retry, Check again and Download again leave it out instead: no button counts a task the core would refuse, and the window shows a listed one disabled, with the refusal's words beside it.
  The check and the remake's creation are one step in Tasks, which moves the result's revision as it creates the remake, so a retry sent while the first is still running is refused too.
  Which writes delete is one judgment in the core (`deletes.ts`), given the facts a payload doesn't hold (which tasks are remakes, and which of an add's inputs its sort makes one), from which every verb's and every action's `deletes` is derived, so no client and no action keeps a table of its own.
  Why: a client that must not delete through a call, such as an agent's tool the host has not asked the person about, needs the core to hold it to that, whatever the agent sends.
  A set has actions too: `find` answers on a set's first page, and `watch` whenever a count changes, the set's total and the actions that apply to some of its records, each with its `reach` and one call over the records it lists; every client asks before an action marked `confirm`, which the window's user may turn off for a Remove that deletes no file (`DESIGN.md`, "A question may stop asking").
  Which verb applies to which task is one table in Tasks, which a task's own actions read too (`verbs.ts`, "Which verb applies").
  A call over a set's action reaches only the tasks its read counted that still stand as read, skipping the rest with why (`tasks.ts`, "A set's reach"); an ended list's own actions reach what is under the list when sent (Waits, "An ended list's record").
  A selection is a set of keys, and a whole view is its filter.
  What each verb writes is in that table too (`verbs.ts`, "What a verb writes"); Pause downloads and Resume downloads are `want: paused` and `want: go` on the queue, a switch rather than a verb on tasks,
  Resume all is `want: go` on every task paused by itself and on every paused add of a task it lets go, Resume add is `want: go` on a task's paused add, and Seed again, with torrents, is `retry` on the done task.
  Why: a stale button, such as Resume on a task another client cancelled, is skipped, no two clients map a verb differently or decide what it means across a selection, "Cancel 30" never reaches a 31st task, and an older client never drops a field a newer core put in a call.
- **A write that takes a list past what the person saw needs their yes past 1,000 entries: a list's answer, Accept and Add without starting included, and Download the rest.**
  Each such action carries its size (the contract's `Size`, whose comment says what each field means), with `ask` past 1,000 or with no count; a client reads the downloads from it and never decides itself which entries are skipped, and the 1,000-entry guard reads `count` alone.
  Tasks counts the size again as the write runs and skips the write as `size_unconfirmed`, with the size it found, unless its `sizeOk` slot holds a yes that covers it (`SizeOk`), so a client asks and sends again.
  A list the write keeps counts by the total Library last recorded for it, within the how many a list below an answer takes, and as unknown when Library has never listed it, since it may hold lists;
  entries not listed yet count by the site's total, and as unknown in a list that holds lists;
  an entry the answer gives a profile, for all of them or by a row, counts only when that profile keeps it, as the answer judges it, and any other only when the filters keep it, and `plan` over a draft answer splits that count by profile (`screened`);
  and a size the core can't read counts as unknown, so it asks.
  An answer that keeps none, as Discard after an answer, never asks, and `confirm` keeps its one meaning, a delete.
  Adds and subscriptions ask nothing, but the add's bound holds: a list no one has seen (no answer near it, no question of its own, no how-many answer in force, no look-up's Download) keeps at most 1,000 entries under the load limit or how many all, then stops with `kept_first`, so its Download the rest asks;
  a how many typed as a number, or a position range's end, holds, since the person named it (`lists.ts`, `planned`).
  A subscription's checks are outside the bound: each takes all its list gained since the subscription began, which the person chose by subscribing, as Automatic how many says (Questions).
  Why the add's bound: a plain add from the CLI or MCP, under a load limit set or brought over past 1,000 or with how many all, would otherwise start a whole channel with no one asked, while the window's Download of the same link asks.
  Ruled out: refusing such an add until it carries a yes, a contract change that makes every list add two steps; capping the load limit setting at 1,000, which the settings show and which leaves how many all open.
  An add's Download (Adds and subscriptions) carries the sum of what it covers:
  each shown list question's own Accept's size, one per item, and unknown for a list still listing its first page or a link not probed yet that names no item;
  its yes stands in for the one each covered list's Accept needs once it opens, up to the size it counted for that task, so a link counted as one video that turns out a list past 1,000, or a list that grew past what it showed, waits for the person's own answer in Needs you, asking again with the new size.
  Why: Download on a 5,000-video channel is one click, every client agrees on when it asks, only the core knows how big the list is, and a yes holds only for what the person saw, since a list can grow between the click and its Accept.
- **One record the contract refuses stops no other.** What the core sends must fit the contract, and a value that doesn't is the core's bug; but a site's odd number, or one another version stored, can carry one to a person's lists.
  So `get`, `find` and `watch` leave out what only describes a record where the contract refuses it, in the smallest part, such as one format's size, which then reads as not known (`fitted.ts` lists those places).
  A record refused anywhere else is left out whole, though the set's counts still hold it: its refs, actions, choices and questions say what a client may do, and one cut short could name every record there is.
  The daemon's log says what was left out, as `left_out`, with no ref that says what a person looked at.
  The other calls' answers say what a write did or would do, so they leave whole or fail, and a test's core leaves nothing out unless the test asks, so a bug fails there.
  Why: one such number kept the window from starting and every command from listing or removing the download that held it.
  Ruled out: checking only where a site's answer comes in, which misses what is already stored, and a record that says it can't be read, which every client would have to show.
- **No answer is larger than a client can read.** A line over `MESSAGE_LIMIT` (`calls.ts`) ends the session of whoever reads it, and with it the window, so the core keeps each one within it, whatever was asked (`messages.ts`).
  A page of `find` ends early, with `next` for the rest: a client pages by `next` alone, never by counting records against its limit.
  A watch's events split over more messages, and an answer that has no pages, such as a plan of thousands of links, fails its own call alone.
  One record too large by itself is left out, as one the contract refuses is, and the log says so.
  Why: the number of records says nothing about their size. A finished download's is about 18 kB, most of it its choices, so a page of 1,000 passed the limit.
  Ruled out: a higher limit, since a page that large also holds the core for seconds, and a lower limit on the count, which a larger record passes again.
- **`watch` is `find` kept live,** resuming from an opaque cursor.
  A cursor from another start of the daemon, or older than its oldest event, gets a reset, then a snapshot of the matching records, never the rest of the history or the library.
  A watch of tasks, whatever its filters, snapshots the matching tasks outside the section `done` and those that ended at or after the time its cursor carries, none of that section's on a watch with no cursor, so a failure, which waits in Needs you or with its paste, always comes;
  a set that names its tasks or its adds (`ids`, `add`) holds every one it names, ended or not.
  It sends them in the order Downloads shows them (`tasks.ts`, `shownFirst`), so a window shows the first rows while thousands are still being read (`live.ts`, `filling`), and says until the last is in that more are to come.
  Until then a client takes nothing missing from the set for gone, counts nothing, and acts on all of it only through the core (`Store.downloadsComing`).
  A record isn't sent for a change it already held when it was read (`front.ts`, `readAt`), as most of thousands change once while a start sends them.
  The queue's counts need every download's record, so a window reads the queue without them first (contract `queueCounted`).
  A client that shows what finished, as Downloads and History do, pages it with `find` and watches the same set for what changes; a start counts every member of the set as held by the client, sent or not, so a task the client paged hears it leave.
  A watch of a set of items or entries may ask to be sent none at its start (`paged`), as either may hold thousands: its client pages them the same way, and hears each that changes, a list as what it holds does, and each that leaves; of a change of a profile or a setting it hears only for those it was sent.
  Other records that never end, such as sign-ins, all match; with `groupBy` it sends changed counts.
  A record isn't sent again because a number about its add moved, such as how many downloads its add's pause holds, which is right whenever the record is read:
  one Cancel would send every other download of that add, so a client that goes on showing the number counts the downloads it holds whose own records offer that Resume, or asks for the set the action's `reach` names (`live/store.tsx`, `useHeldNow`).
  A resumed watch counts as held every record its client may hold (`hub.ts`, `resume`), so a record that left meanwhile always gets `left`, and one outside the set the client never held may get one too, which it ignores;
  for that, each owner marks its changes (`hub.ts`, `changing`):
  a task's lock marks it;
  a change that moves every task, such as the queue's pause or a profile's new version, marks them all, and a sign-in look or a settings write marks every sign-in.
  A watch whose client read too slowly, so the log dropped a change before it was read, starts over the same way, mid-stream (`hub.ts`).
  Each message of a watch carries all it made while the last one waited for the client's ack, up to a batch or what a client can read.
  Each record a watch sends, in a snapshot or a change, carries the `view` it was read at (`db.ts`, `viewOf`), a number on the order of the daemon's reads and announced changes within one start.
  Two watches deliver one record's changes in no common order, and the hub's `seq` labels an event, not the read behind its copy, so only `view` says which copy is newer:
  a record is labelled with where its read's view was fixed, taken right after the statement that fixes it, so of two copies the one with the larger view holds every commit the other does, whichever read began first;
  `keeps` asks where a read began instead (`startOf`), as which changes the view holds.
  What the label still doesn't promise: what a read takes from memory (progress, holds, sign-in looks) is read whenever the code reaches it, not at the view, so the next change corrects it;
  an exact label for the database's own rows takes the number in the same step as the fixing statement, with no yield of the thread between (`db.ts`), where a commit counter row read inside the snapshot would need a migration and a count at every write.
  A client that holds a record from more than one watch keeps the copy with the larger view in every set those watches fill, whatever each watch is doing;
  a read by `get` or a page of `find` carries no view, so it is no copy to keep or to replace, and a page's record stays as read until its own watch sends it;
  views of different starts of the daemon don't compare, so a client drops what it kept at each new session.
  A core that sends a whole record without its `view` is not read by this client; a cut one without it, from an older core, counts as the newest.
  A window asks for its lists of downloads with `fields`, without each one's resolved choices (`live.ts`, `sentToLists`): they are about nine tenths of a record. The few a row shows or is ordered by, such as the folder and the most height, are asked for alone (`status.ts`, `rowChoiceKeys`).
  It asks for its lists of items without a list's completeness, which names every entry several times over: how many of a list's things are there, missing, on their way or gone is counted beside it (`library`).
  What shows a download's choices, such as its details or a question, watches that download whole.
  What the add panel's settings show of a paste is read whole from the few links that stand for all (`paste.ts`, `standIns`).
  Whole and cut copies are kept apart, each newest among its own kind by its `view`, so none ever takes the other's place and the choices on screen never go missing;
  a row and its download's details may differ until the next event.
  The CLI and agents ask without `fields` and get whole records.
  Why: a client never applies one start's events to another's state, two sets on a screen never show different copies of one task for longer than the next event takes,
  the older copy of a task never replaces a newer one however the watches are paced,
  an agent watching a 10,000-task add reads counts, a client that slept through a task's end sees it done, not stuck, a burst of changes, such as a list's next entries, costs a round trip per batch rather than per record, and a stalled client costs the daemon at most a batch per watch.
- **Everything the core names is a code with parameters:** each error, notice, hold, action and wait reason, and each state and record type it sends.
  Clients write the text from catalogs in the `client` package; a code's English message is shown only by a client that doesn't know the code, and nothing parses it; an engine's raw output travels only as a parameter of the `engine_error` code.
  A site's words for turning a downloader away, which the engine picks from its output, travel as the turn's `said`, cut short and without secrets by the core, and clients show them as plain text after their own sentence, unless the failure's or the wait's sentence above has already quoted them (`triedText`).
  What a refused field takes (a problem's `expected`) and a refusal as a whole (its `_tag`) are codes too, so no text the core wrote in English reaches a user while the client has the code.
  The core serves its whole contract as JSON Schema from `get` on its schema ref, every code with its parameters and English message and the choices included, with every code and `where` field it accepts as closed values, so a misspelled one is refused with what is allowed,
  and each action code lists the record types that offer it (`on`), and those that offer it only on their notices (`onNotice`, the queue's notices being a place of their own), so no client keeps a table of it.
  A failure, notice or hold code that takes no parameters accepts any it is sent, so an older client still reads a code a later core gave one.
  A site's, a tool's and an engine's names for people are the core's too:
  its site rules and tools table carry them, as its English does for the engines that are no tool and no site, the work Arroxy does itself;
  its schema serves them as `sites`, `tools` and `engines`, which `find` with `fields` fetches alone, and its own English words a `site`, `tool` or `engine` param by them through one wrapper, while records and params keep the key;
  every site the core keys by a name of its own, Arroxy's own sites included, and every engine id it sends gets a served name.
  The values of each enum a client lists on their own for a person to pick, such as the sign-in sources, which a newer core may grow, are served beside them as `enums` (`listedEnums`, `served.ts`), which `find` with `fields` fetches alone.
  A client asks for them only when a value has no words in its catalog, and words that value by the core's message.
  A client words such a param from its own catalog before the served English (`client/src/names.ts`).
  Why: clients in other languages, agents that need stable codes, older remote clients meeting codes added after them, and an agent with no docs that learns the core it talks to, whatever its release.
- **Every string the core sends is a site's text or its own, decided where its field is declared:** a title, a description, an uploader, a chapter, track or playlist name, the id a site gives an item, a format or a track, a file or folder name built from a title, a tool's output and any code param or message that carries one are `SiteText`, and the served schema marks them `x-site-text`.
  A code's param that is a ref is marked `x-ref` instead: no message shows it, and the ids in it are marked as in any ref.
  The core's own words and values (keys, versions, tools, a path the person chose) are `OwnText`, and a free JSON value is `SiteJson` or `OwnJson` the same way.
  A code's message is a site's text exactly when one of its params can be.
  A contract test fails for any string the core sends that is neither, so a field added later can't slip through unmarked.
  Why: a site's text can carry instructions, and only the core knows which fields came from a site, so a client that must treat it as data, such as an agent's adapter, keeps no list of its own.
- **Only the core says what a link is:** `plan` returns, without asking the site, each link's site, whether a downloader takes it, whether it names an item, a list or both, which links of a paste repeat an earlier one, leading to the same download before any answer, and, for a link whose item `recognize` names, that item's state in the library and its unended tasks.
  It adds the verdict a client shows for such a link: already in Downloads, naming that copy, or had, naming the result (`InputPlan.verdict`).
  A client finds the links in a text itself and sends only them, or, of a text the person put in the box where links go that holds none, the text, which the core reads and asks no site about; it shows the verdict as the core gives it, never working one out from the item's state.
  Why: a re-pasted link shows as in Downloads or had before it becomes a task, the same in every client, with the asking paste's own look-up never counted as a copy, and of a text with links in it the rest, a password included, never leaves the client; a text with none reaches the core, but no site until the person asks for a search of it.
- **An add of a link the verdict calls already in Downloads asks first, and adding a repeated link again makes another copy:** `add` leaves it out, and each copy of it in the call, and a look-up's Download leaves its task looked up, each with the skip `in_downloads` naming that copy, unless the call says `again` (Add it again);
  the verdict is about a link's item, so a link naming both asks only when the add takes its item, as its own choice or its task's plan says, and a list never asks;
  one whose add sets no item or list is judged once its task is made, by that task's plan, and is added when the plan asks which it takes, its answer deciding, which asks first in turn:
  any write that makes a task start making a video another add's task in Downloads makes (its or its add's choices or profile, a fallback to one, its or its add's Use current versions, the answer that decides a look-up, a Retry or Start over of a task that ended) writes nothing and is skipped `in_downloads` naming that task,
  unless the nearer of the layer its edits write and its add's that sets duplicates says to download again, as `again` does;
  the report of such a write offers Download again (Add again without starting for one adding it paused), the same write with duplicates `again`, built by the core, so no client composes it, except where that write wouldn't pass: one clearing choices, or an add's whose task's own layer sets duplicates;
  one judge in Tasks decides it for the add, every such write, as written, and a look-up's Download (`copiesInDownloads`);
  a task of a link naming both that takes its list or still asks which counts as no copy of the video;
  a paste's look-up, which starts nothing, never asks, and the actions whose point is to add a link again (Download again, Add it again, a list added again under its edited filter) send `again` themselves.
  `again` on a link whose item the verdict calls in Downloads or had sets its task's own duplicates choice to download again, in the layer that task's own edits write, so the add makes another copy, as an entry's Add it again does;
  a link not known then to repeat one, as one its site leads to another address, is judged again as its look-up finds its item (`copyOnceKnown`), a duplicates choice made since winning and what the same add made left out;
  with `again`, a link naming both whose add sets no item or list is copied while its task's plan takes its item or asks which it takes;
  on a link that repeats nothing it changes nothing, and a list's entries keep their list's duplicates choice, unless the copy's task later takes its list, whose entries you have are then copied too.
  A look-up's add of one link offers its Download again (`download_again`, `download_again_paused`) beside its Download while the verdict calls its item in Downloads or had, of a link naming both that takes its list the switch to its item with it:
  a client words the answer as a button of the core's, never its plain Download, which still asks, or for a link you have, ends as its duplicates choice says.
  So does the look-up's task while its question is open, a Download again with a second call shape beside a done task's Retry with duplicates `again`: the question's answer, or its Add without starting, with duplicates `again` beside the choices it writes, under the answer's slots, which a client fills as it fills the answer's, so Choose first's Download makes the copy the add's promises.
  Why: a person who pressed Download three times got three downloads of one video, and one who pressed Download again on a video they had got none; every client, the CLI's `--again` and an agent's tool argument included, gets the same question from the core, whose verdict is the one `plan` already shows.
- **What a person pieces together from a screen comes back from one core query,** such as why an entry is where it is, whether a list is complete, or why an entry no check has recorded wasn't reached (`notReached` on the entry record).
  Why: an agent has no screen, and clients that each wrote the same joins would drift apart.

## Agents

- **An agent reaches Arroxy through the CLI or the MCP adapter, and both are clients that hold no product rule:** each reads what the core serves and sends the calls and actions it composed.
  Why: an agent's answers never disagree with a person's screen, and a feature that reaches the contract reaches every agent with no change to either.
- **The MCP adapter is eight tools over the contract's calls, the same for every core of a contract version: `describe`, `plan`, `add`, `get`, `find`, `wait`, `write` and `delete` (`packages/mcp`).**
  A host lists them with no core running; a feature adds fields, refs and actions, never a tool.
  Each tool's input schema names the payload's top-level fields and the core is the validator, whose refusal names each bad path and what it allows.
  Why: one tool per command would need a running core to list, change with every feature and fill an agent's context.
  Ruled out: tools built at run time from the schema, as the CLI's commands are.
- **A tool's annotations say whether it reads, adds or destroys, and only `delete` destroys:** `add` and `write` send `noDelete`, and the core refuses any part of such a call that would delete something that can't come back, as `would_delete`, by the one judgment of which writes delete, from which every action's `deletes` is derived.
  Why: the agent host asks the person before a destructive tool, from its annotations alone, so a destructive write through a tool marked additive would skip the person's yes.
  `write` says it reaches the open world, as `add` does, since it sends an add's call too: a host that asks by that asks for both, before a Pause as well, unless its person lets the tool run unasked.
  Ruled out: marking every write destructive, which has the host ask before every Pause, and a table of deleting writes in the adapter, which would drift from the core's.
- **The MCP adapter starts nothing until a tool is called:** it lists its tools and answers `describe` from its own code, and its first call that needs the core opens a session through `connect()`, which starts the app as for any client.
  It runs as `arroxy mcp` over stdio, calls share one session and one start of the app, and no token is ever in an agent host's config.
  A host's config names the program by its absolute path, since a desktop host has no terminal's PATH: the `arroxy` command where the install has one, which names itself to the CLI in `ARROXY_COMMAND`, else the app's binary in Node mode or the package's own way in, one answer per install from `@arroxy/os/hostCommand` that `arroxy mcp --help` and the Agents screen both show.
  A coding agent gets it as a prompt to follow, the Agents screen's Copy prompt or `arroxy agents prompt`, which prints the same text and needs no core, so one fixed line in the README and on the site (run it and follow it) connects any agent that can run commands, on any install where a terminal finds `arroxy`.
  Arroxy never writes another app's settings: the Agents screen adds the server by the app's own install link (Grok Build's, which keeps its `cursor://` link, VS Code's, VSCodium's, LM Studio's, and Kiro's on kiro.dev, which opens Kiro) or Claude Desktop's MCPB install file, each made from that answer and confirmed in the app, and gives a coding agent a prompt to add it to its own settings.
  A core that quit ends the session, and the next call opens another.
  An adapter older than its core fails the call as "Arroxy was updated: call again", and once no request waits on an answer either way it `execve`s the `arroxy` command that started it, keeping the host's process and pipes and handing the next adapter a 2025 host's `initialize` and the bytes it read (`packages/mcp/src/stdio.ts`), which then tells the host its tools changed.
  On Windows, which has no `execve` and whose installer stops every process its folder runs, the `arroxy` command run as `arroxy mcp` is a relay that holds the host's stdio and runs the adapter as its child (`packages/shell/launcher/launcher.cs`, `Relay`).
  It starts a new one when the host's next message comes, never as soon as one dies, since the installer may still be replacing the app, and answers a request the dead one held with "call again", once.
  There an outdated adapter exits with a code of its own instead, and the relay starts the current one at once; the variables, the handover and that code are frozen, since a running relay is never updated.
  Where neither can (no command, as in an AppImage, a Flatpak or the portable build), the call says to restart the server in the host instead, and the adapter ends.
  The adapter is one bundled file that imports nothing but Node's own modules, so an update that replaces the app's files under a running adapter never mixes two builds in it.
  Why: an agent host starts its servers with its own start, often while Arroxy isn't running, more than once and pins one that dies within seconds, and keeps them running across Arroxy's updates.
- **A result is JSON that fits 20,000 characters, never cut:** a page of records is asked again at half its size until it fits, saying in `fewer` that it was and how one call lists more, an add asks for a page of its tasks, and has its skips grouped by reason and link (Adds, above),
  a record that alone passes it comes from `get`, or as `find`'s page of one, without its biggest parts, biggest first, until it fits, each named in its `omitted` with the `get` that reads it:
  a field, or, inside a field too big to read alone that a dotted path splits, a part of it by its path,
  so an asking download whose question passes the limit keeps its state's tag and its question's prompts, and an agent reads a download's state, actions and files in one call;
  a part too big to read alone that no path splits (an array, a site's text) is named all the same, and its `get` answers `too_big`,
  a plan of several links gives each link an equal share of the result and leaves out an entry's biggest parts the same way, named together in its `omitted` with the one call that reads them, the same plan of that link alone,
  a plan of more links than one result could name is refused before the core plans any,
  an answer of `add`, `write` or `delete`, or a refusal, that passes it keeps some entries of each kind of its longest lists, and an action's call or a set named by its ids whole or not at all, `shortened` naming each part with how many there are, by kind, since a call that took effect can't be asked again and must not be sent again (`packages/mcp/src/shortened.ts`),
  a part is read by dotted paths in `get`'s or `find`'s `fields` (`state.question.prompts`; objects only, never an array's entries; the core answers each keyed by its path, and leaves out a part the record lacks), `get`'s reaching a field only `get` reads, such as a download's offer,
  a wait ends within 50 seconds, and the schema is read through `describe`, in parts, never whole.
  Why: agent hosts cap a tool's output and end a call after about a minute, and a cut record is a wrong one.
- **A site's text reaches an agent through MCP marked as data:** the adapter sends each value the served schema marks `x-site-text` as `{"untrusted": …}`, by the marks alone, and writes a code's message made from site text from the code's own words, its placeholders left beside the params (`packages/mcp/src/untrusted.ts`).
  A black-box journey fails if a site's text reaches any read tool's output outside an `untrusted` value.
  Why: Anthropic's guidance against prompt injection is to send third-party text as JSON data, never in prose, and MCP has no flag for it.
- **A wait through MCP returns within 50 seconds and names the next call, by the answer's shape alone:** `wait` again while unsettled, else `find` on the tasks that wait on a person when there are any, else none, as the settled answer says what its downloads brought (`made`), and `find` on the waited tasks only where it doesn't.
  An answer past one result leaves out its groups' refs, names only the first of the tasks that need someone and, last, drops `made`'s lines for each download, never leaving out whether it settled, its counts or that next call (`packages/mcp/src/wait.ts`).
  Why: agent hosts end a tool call after about 60 seconds, and an agent that knows the next call never polls blindly.
- **An agent changes how Arroxy connects only on the person's yes, whichever way:** the core skips its change of the setting `route` as `route_unconfirmed` without `routeOk` (`settings.ts`, `personSets`), the adapter asks in the host's form and drops a yes the agent wrote, and where the host shows no form the skip names the command the person runs (`packages/mcp/src/personSettings.ts`).
  An agent's yes to bringing old Arroxy's things over still brings the person's old proxy, which the import's question names.
  Why: whoever runs a proxy sees where Arroxy goes, going around the person's own shows sites their address, and a site's text can talk an agent into a write.
- **An agent uses a server by its own address (`\\server\share`) only where the person uses it already, or on their yes:** a core on Windows refuses its plan, add or edit whole as `server_unconfirmed` before anything looks there (`front.ts`, `serversAsked`).
  The yes, `serverOk`, names the server it is for: the adapter asks, and takes none from an agent, as for the route (`packages/mcp/src/servers.ts`).
  Where the host shows no form, the refusal names the command that sends the same call, or none for a call too long for a terminal, whose server the person allows by saving a download there from the window.
  In use is a server any profile or your defaults named a folder on, that Arroxy ever reached a folder on, or that a drive is mapped to now; a mapped drive's letter never asks.
  The server is the host, not the share, by the name given: another name or number of the same computer is another server, since a look-up of it would be a look.
  Every folder and file of a call is found by its type, `Path` or `Folder` (`packages/contract/src/places.ts`), so a field added later with either is covered.
  Get all that is missing, which names only its list, is asked about the folders of what it would add again.
  Why: Windows signs in to a server with the person's account at the first look at such a path, which only a server they trust may see.
- **A question reaches the person through the agent host's form where it fits one, and the agent always:** `wait` answers with MCP's `input_required`, one question a round, when the host takes forms and the prompts that act under the preselection fit a flat form, and asks in another round the prompts the person's picks turn on.
  Otherwise it hands the agent the question, without its plan, which would pass a result.
  The person's values go into the slots the core named, their decline is the question's Discard, and a dismissed form leaves the question open (`packages/mcp/src/form.ts`).
  The yes to a size past 1,000 downloads is asked once the core says the size the person's picks give, and their no sends nothing more.
  Why: any client answers a question and the first answer counts, and a formats picker, a folder or a long list of entries doesn't fit a flat form.

## The Telegram bot

- **The bot is the person's own, made by them at Telegram, and a client like any other.** It lives in `packages/telegram`, speaks the contract over a session the core opens for its device, and knows nothing else of the core but what it is given to run (`bot.ts`, `Home`).
  The core keeps its key, its person, how it is set and what it must remember (`telegram.ts`), and runs it through an interface of its own, so neither imports the other; `main.ts`, where both meet, hands the one to the other.
  Why: what the chat may do is then judged where every client's calls are, and its words come from the catalog every client reads.
  Ruled out: one bot of Arroxy's for everyone, which would see what each person downloads, or hold the key of every person's bot.
- **Whoever holds the person's unlocked phone has the chat, so its session may do little** (`session-limits.ts`): add links, act on downloads, pick profiles and set the bot itself.
  What isn't listed there is refused.
  An action of a record that would be refused comes to the bot without its call, so that a message can say that it is done at the computer.
- **It answers one person, in their private chat:** whoever sent the code shown on the core's own computer, once and within ten minutes.
  Whoever sends that code too late is told so; anyone else gets no answer, and nothing of theirs is kept or logged.
- **Telegram reads what the chat says, so no message names a path, only its last folder or file, or the address of the person's proxy** (`wording.ts`), though the same words name both in the window.
  What was added elsewhere is told only while the person wants to hear of every download: that is asked as a message goes out, which may be a day after it was made, not only as an end is written down.
  A download whose link they sent here is theirs to hear of though it was added elsewhere before.
- **It asks Telegram for messages and opens no port,** by the person's route, so it works behind any router.
  It keeps no place in Telegram's queue, whose numbers start anew after a quiet week: it stores the numbers it has dealt with until Telegram has forgotten them, and adds a message's links under a key made of the message, so a message that comes twice downloads nothing twice.
- **Each download has one message, its card,** changed in place while anything of it is to come, after a restart too: at once as it stands otherwise, and every ten seconds where only its figures moved.
  Another message that tells of the download takes its place; the one that says it is done leaves it in the chat where the person keeps it (`progress`), to say only what was downloaded.
  What is still to be done to the older one is stored until Telegram has done it, since a stop may come between.
  Telegram deletes no message older than two days, so such a one is cut to the download's name.
  A button names what it does and its download, nothing more, and is looked up among the actions of the download's record as it is pressed, so an old one does only what is still offered.
  Ruled out: keeping each button's call, whose revision is stale by the next step of the download.
- **What the person opens in a card, a list of profiles or a question, stands in the card and is kept for that run alone** (`card.ts`, `View`), so after a restart the card reads as its download does and the question starts again.
  The chat asks only what a profile or the person set to be asked; the rest of an add that asks first (`"*": "ask"`) is shown as what it would make, with Download, another profile and no (`question.ts`).
  Why: one screen can show twenty choices, a chat one.
  A link to a video opened from a list is taken as the list, as a paste is, so that one question shows all there is to pick: that video alone, all of them, the first few, or those ticked by name (`choosing.ts`).
  That video alone is the same download begun anew as the item.
- **What waits for the person is told in a message of its own, once for each wait** (`tell.ts`), all downloads that wait for one sign-in being one wait (contract, `waiting.ts`), and not where the card's first words said it already.
  Why: a phone rings for a new message and not for a changed one, and an expired sign-in can stop thousands of downloads.
- **What keeps the bot still until the person acts is a notice on the queue's record** (`packages/core/src/telegram.ts`, `notice`), since a bot that doesn't work can't say so itself.
  Telegram out of reach is none: it is tried again by itself.
- **An end is told from a row written in the transaction that ended the download** (`news.ts`), one for each reader that listens, kept until it was told.
  A list is told as one, once nothing of it is to come, which is asked outside that transaction and every two seconds at most, since the answer reads all under the list.
  Why: a finished download may be removed from Downloads seconds later, a stop may come between the end and its telling, and two ends may share one moment, so no later read finds every end.

## The webhook

- **The core calls one web address of the person's as a download ends or comes to need them, and runs no program** (`webhook.ts`).
  It hears of ends as the Telegram bot does, but of each download of a list apart, since a program acts on files.
  A call is written down whole as it happens and tried for a day, each on its own times, so neither a stop nor one the address refuses holds up or loses the rest.
- **The address makes the core send requests where the core stands, such as inside a home network, so a person alone sets it, on the core's own computer.**
  No redirect is followed, and nothing of an answer is read, kept or shown but its status.
  The address often holds a secret, so it lies in a file as a key does, no agent is told it over MCP, the command line shows its host alone, and no log line or report has it.
  Ruled out: refusing addresses nearby, which is where a home's own programs answer.

## Languages

- **Every word a person reads comes from a catalog,** the renderer's (`packages/renderer/src/locales`), the client's (`packages/client/src/locales`, the core's codes and the words the shell and the CLI say) or the core's own (`packages/core/src/locales`, the release notes).
  The English source is `en.source.json`: each string with its text (ICU), a note saying where it sits and what it does, and, where its box can't grow, a length limit.
  `pnpm i18n build` writes the plain `en.json` the window and the client load; `pnpm i18n check`, a step of `check:static`, holds the two together and refuses a string with no note.
  A translation holds only text, under the same keys.
  `pnpm i18n translate`, `review` and `finish` make a language on the maintainer's machine only, never in CI and only with `--run`: `claude -p` translates each new or changed string (hash of its text, note and limit) with the language's glossary into a draft held in `i18n/state/<lang>.json`,
  a model of another vendor translates each draft back and says whether a person would understand something different, and `checkTranslation` runs last.
  A catalog file holds only texts a reading passed, so a draft or a failed string reads as English.
  A reading blocks a text only for a different meaning: it answers `same` or `differs` and adds notes on style, tone and grammar at an edge count, which never block, and glossary words and screen labels stay with the deterministic checks.
  `differs` gets a second, independent reading, and the text is blocked only if that one says `differs` too (`i18n/strict.json` lists the strings of irreversible actions, which one reading blocks).
  A blocked text goes back to the translator once with both reasons quoted, and a retry blocked the same way keeps English.
  A text that passed is never taken away by a later one: a re-send for other glossary words, or the translator's one rewrite from the reader's notes, is read once, replaces the text only if it reads `same`, and otherwise leaves it shipped, and a change to English's note alone sends and reads nothing again for a string that passed.
  The state keeps each string's back-translation, notes and objections, and `pnpm i18n status <lang>` lists every string shipped with an objection or kept in English after two readings, in English, for the maintainer to audit.
  Why: a single back-translation is lossy, and its verdict on the same text changed from round to round, so style objections turned correct translations into English and a note-only edit could turn a passed string English.
  With `--exchange <dir>` the script calls no model: it writes each prompt to the folder, named by its role and its hash, for an agent's session to answer beside it, which can run the calls at once on any provider (the read-back still on a model of another family), and the same command run again reads the replies.
  Everything else, chunks, checks, state and fail-closed, is the same on both routes, and a rerun reuses each answer given to the same string under the same instructions, however the pending strings are grouped.
  A string that fails keeps English, in the file by its absence and at runtime (`translator` falls back to English's words, i18next to `en`), and is not retried until its English changes; a string made only of names is never translated; `i18n/state/<lang>.json` records this, so a rerun does only what is left,
  and `pnpm i18n check` refuses words no review passed.
  The state file holds only what a reviewer of the translations needs, never a counter every run changes: the tokens spent are kept per checkout (each worktree has its own) in the ignored `.dev/i18n-usage/<lang>.json`, where `status` reads them, and the model ids are rewritten only when a run uses another one, so two language branches conflict only on real translations.
  A sentence that names one of the app's screens writes that screen's label as its language's catalog gives it, unchanged: `i18n/screens.json` maps each screen's English name to its label's key, the script gives both models the labels and refuses a translation without them, and `scripts/i18n/screens.test.ts` holds every shipped catalog to it, so renaming a screen or its key starts there.
  A string that is a screen's name, not a sentence that mentions it (its title, "Settings sections", an "Open Settings" button), reads as an everyday word at a sentence's start, so `screens.json` lists those keys under the screen's `names`, and each must write the label too; a new title or Open button goes into that list.
  A glossary term that a Settings row or a screen's label is named by, such as "download shortcut" or "details", is worded in each glossary as that label words it, so a sentence and the label it points to use one word.
  `i18n/term-labels.json` maps each such term to its label's key, and `scripts/i18n/termLabels.test.ts` refuses a glossary whose word the label doesn't contain; a changed word changes in both, and the glossary edit sends again the strings that use it.
  A translation can bring a term's idea into a sentence whose English never names it, which the glossary, matched on the English, can't see; so each language lists, per term, the stems of the words it must not be written as (`i18n/wrong/<lang>.json`, `scripts/i18n/wrongRenderings.ts`).
  The script refuses a translation that writes one and sends one already shipped again with the reason quoted, `scripts/i18n/wrongRenderings.test.ts` holds every shipped catalog to the lists, and a review that finds another word for a term adds its stem there.
  Why: a note beside its string is seen and changed with it, so it doesn't drift from the text the way a separate notes file does.
- **A change lands with its English alone, and its translations follow:** `pnpm i18n check` counts the texts that wait in each language and passes, and `pnpm i18n check --release`, which the release build runs before it makes a release's draft, refuses while one waits.
  A text whose translations were refused waits too, so no release ships it in English unnoticed: `--retry-failed` tries it again with the reason quoted, or its English is worded another way.
  Until its translation is there, a new text reads as English, and a text whose English changed keeps its old translation until the next translation run of its language.
  An old translation that can't stand for the new English goes, so the text reads as English: one that fails a check every translation passes (a slot, a plural, a length, a screen's label), and one of an irreversible action (`i18n/strict.json`).
  `pnpm i18n build` takes such translations out of the catalogs, and `check` refuses a catalog that still holds one (`scripts/i18n/check.ts`).
  A branch that translates a text and one that changes its English can each pass and merge into such a catalog: a branch of translations is made from the newest `next`, and the one refused runs `build` on it and lands again.
  Why: translating takes long, and in every branch it held up each change; one run translates many changes together, languages side by side.
- **A window loads English with itself and another language's two catalogs, its own and the client's, when it first shows that language; the CLI and the shell load every language up front** (`client/src/catalogs.ts`).
  Why: a window shows one language at a time, and the phone web app fetches each catalog over the network, about 300 KB a language, so every window would otherwise load all of them.
  A language whose catalogs can't be fetched reads as English, in English's direction.
- **One whole sentence per key, ICU plurals and selects, `Intl` for numbers, sizes and dates, and no plural made in code.**
  A language's catalog is held to English's params, tags, select options and plural forms, and to its own script, by `catalogCheck.ts`, which runs on every `locales/*.json`, so a language added later is held to it with no edit.
- **The language shown is the best match for the preferred languages among the shipped ones** (`contract/src/language.ts`, which the client wraps with its own shipped languages and the core uses for the notes): the same language in the same script in any region matches, another script doesn't, and English is the fallback.
  The window and the shell take the device's Language setting when it has words, else the system's list in order, so a setting with none, such as one old Arroxy kept, gives way to the system's languages rather than to English; the CLI takes `LC_ALL`, then `LC_MESSAGES`, then `LANG`, with `C` and `POSIX` meaning English.
  `languageShown` decides it for every client and also names the language asked for that has no words: the setting's, or while it follows the system and none of the system's languages has words, the system's first.
  The core alone says which language that is, on a device's record (`lacking`), from its Language setting and the locale its window reports as its session opens, and on the import's language line; a client's "no words" line and its Ask button show only where the core names one, so they come together and a language that ships stops counting as missing with no client's edit.
  The core offers to ask for it (`ask_for_language`, a vote) until a vote for it went, and once on first start as an offer of its own.
  Why: it needs no table per language, and a language added later is matched with no edit.
  Ruled out: a table of each OS tag to a shipped language, which every new language would edit.
- **The CLI words its own messages in that language, and keeps command names, flags, the help built from the core's schema and `--json` output in English.**
  The MCP adapter is English throughout, with the codes' stable names, since the user's agent talks to the user in their language.
  Ruled out: translated help, which needs a key for every schema field and has an agent read help in the machine's language.
- **Layout holds in every language by rule:** logical CSS only, directional icons mirror under `rtl:`, and user text is isolated in `<bdi>`.
  Three walks of the fullest screens run in `en-XA` (longer) and `ar-XB` (right to left), failing on text a box clips with no ellipsis and on a page that scrolls sideways; other screens are looked at by hand.
  Fonts are in DESIGN.md, Typography.

## Subprocesses and files

- **No native code of our own but one module:**
  no native modules, SQLite included (it comes through `node:sqlite` and `@effect/sql-sqlite-node`), and no helper executables but the tools the manifest lists, except the shell's one native module, on Windows only:
  a Rust N-API addon (`packages/shell/native/`) that calls `ShutdownBlockReasonCreate` on the shell's hidden listener window, so a shutdown or logout waits for the daemon's drain (Daemon).
  The app runs without it, as every check's build does; process control keeps `taskkill` and the PID check (`spawner.ts`).
  Adding any other, such as a Job Objects addon if orphans become a real problem on Windows, is the maintainer's decision, triggered by a real problem, not a predicted one.
  Why: Windows holds a session's end only for an app that gives it a reason through a window it made, which neither Electron nor Node can.
- Host sets up every tool and model from one signed manifest, which also names the sites Arroxy refuses (`tools.ts`, "Host's tools: one signed manifest").
- **The tools manifest says of the browser extension only which stores have it now** (`extensionStores`): names of a closed list, `firefox`, `chrome` and `edge`, and nothing else in it, ever, no address, id, version or words.
  The page and the id of each store are the build's (`storeListings`, `packages/os/src/browsers.ts`), so the worst a wrong list does is show or hide a link the build already had.
  A missing field means none, a name a core doesn't know is skipped, and a later list may take a store out, which takes the offer back in a window that is open.
  Why: a store lets the extension in days after a release, or takes it out, and no release can wait for that.
  Why nothing else: a list every running Arroxy takes within the hour must not grow into settings changed from afar, where what the app does is no longer what was built, tested and released; what else should change comes with an update.
  Ruled out: a flag in the code beside it, which could disagree with the list; and asking the store itself, which tells it of every Arroxy.
- **A tool's version that breaks an older Arroxy goes only to the newer ones:** the manifest names it among the tool's `gated` versions, with the conditions a core must meet, and a core takes it only when it knows and meets each one (`manifest.ts`, `Gated`), going on with the newest of the tool's `versions` otherwise.
  A tool no release had before has only gated versions, since an older core shows every tool it is given and never sets up one it doesn't know; with its last version taken back it leaves the manifest, and the cores that had it go on without it.
  A core puts the ones it takes in their place among `versions` as it reads the manifest (`forCore`), so nothing past that knows of them.
  Why: one manifest serves every release still installed, and holding a version back from all of them until the last one updates would hold back each site it fixes.
  Ruled out: a manifest of its own for each release, which is one more to sign, renew and withdraw from each time.
- **A new stable yt-dlp or gallery-dl is published with no person in between** (`scripts/tools/update.ts`, run by `.github/workflows/tools.yml`): it is taken as soon as upstream's signed checksums name it, built, and tested on each system with the real-tool tests of the releases people run, at their own tags, on the very files that go out.
  Those tests decide who gets it: every release passing gives it to every core, an older one failing gates it to the releases after that one, and the newest failing gives it to no one.
  So does Microsoft Defender flagging a Windows file of a new build (`scripts/defender.ps1`), which holds the version back everywhere, since on Windows it would vanish as it is written.
  An Intel Mac doesn't decide: GitHub's is too slow for the time limits of the releases' tests, so a good version would fail there. What went out is tried on one once a day (`tools-intel.yml`), which only tells.
  Every other tool, and what the manifest holds that is no tool's, changes only in a run started by hand.
  Why: a site's fix waits for no one, and it is an installed release that runs the tool, so main's own tests would miss what breaks there.
- **A publish changes one thing, one tool or the settings that are no tool's, and such runs go one after another,** each reading the manifest served as its turn comes (`tools.yml`, the group `tools-one`).
  Why: one that fails, as when an upstream server is down for an hour, holds back no other; a release's failing test says what it can't run, so that alone is gated; and the manifest that goes out is the very one its tests ran on.
  The price is a wait: a new yt-dlp behind an FFmpeg goes out an hour or so later, though a withdrawal waits for no run.
  Ruled out: tools built and tested side by side and joined as they are signed, which publishes a manifest no test ran on; one test of them all, and each alone once that fails, which is two ways of publishing for one.
- **The published manifest is the only record of what is published,** withdrawn versions included (`Manifest.withdrawn`), so taking a version back is one signed list with no build, and nothing later brings it back unasked.
  The pin in `pins.json` is what the repository's tests run on; a publish takes the newest of the pin, the published version and upstream's, so an old pin takes no one back.
  A build made on a manifest that another replaced publishes nothing, so a withdrawal during a publish stands.
  Ruled out: a commit that moves the pin at each update, which needs a token that can write `main`, and a file of withdrawn versions in the repository, which waits for a landing.
- **Only the job that signs holds the keys, and it runs no one else's code:** it installs no package and unpacks and runs nothing it is given, only checks hashes and signs, since GitHub ties an environment's secrets to a branch and to no workflow, and whatever runs beside a key can take it.
- **A run from a checkout ships no manifest:** it takes the dev tools cache `ARROXY_DEV_TOOLS` names, which `scripts/tools/build.ts` builds and signs with a dev key, as its manifest in both the unpackaged app and `pnpm dev start`, only in the dev sandbox, on CI or in a throwaway VM, never on a developer's own computer.
  Why: its tools are downloaded binaries.
- **While the queue is paused, Host downloads nothing no step waits for,** first setups, tool updates and models alike, and the tools view says a setup waits for Resume; the daemon tells Host each change of the queue's want (`allowUnasked`).
  Arroxy's own update downloads only when the user picks Install, which passes the pause (`update.ts`, "A paused queue holds neither").
  Why: Pause downloads stops Arroxy's downloads as a user expects.
- **A user may run their own yt-dlp, gallery-dl or FFmpeg instead of the listed one, told what it costs,** through the core setting `tools.<tool>`, a file on the core's computer, which unset runs Arroxy's again.
  A session of that computer alone may set it, and only to a file that runs (an absolute path to a file, executable outside Windows, FFmpeg's `ffprobe` beside it), checked before the write's transaction opens, since a drive may take seconds to answer: the file runs with the user's rights, so a paired device never points the core at a program; the CLI on that computer may, as its user may.
  An AI agent over MCP on that computer may only switch to a copy the core offers (below), and only on the person's yes, `foundOk`, which the adapter asks in a form that names the file and never takes from the agent (`packages/mcp/src/personSettings.ts`).
  The core looks at that copy anew as the yes comes, and takes none that was downloaded or has beside it, or beside the file its link leads to, what may be a program Arroxy saved (`host.ts`, `toolStands`).
  Any other file an agent names, or brings by its answer to the import's question, as a paired device by its answer, is refused and never looked at, since a site's text can talk an agent into a write.
  An answer's refusal is `this_device_only`, with the command its person runs; that of an agent's write, `person_sets_tool`, says what the agent may do instead where that can help, then the button its person presses, then the command, which is all a host without forms gets.
  One with a shell has its user's rights already.
  While it is set, the core's record carries `own_tool`, saying Arroxy won't update or test it, so keeping it up to date and safe is up to the user, with Use Arroxy's own; a write that sets it reports the same notice, so a dry run tells the cost before it takes effect.
  Every way to set one says it first: Settings and a terminal's `setting set` by that dry run, an offered copy because its action is marked `confirm`, and the import's question by the notice on its record.
  Engines run it with the same arguments as the listed one: an older file that lacks one fails as any engine error.
  Sites still refuses the manifest's sites before any engine.
  How Host looks at, runs and holds it is in `host.ts` ("A user's own tools").
  Why: old Arroxy let advanced users pick their own tools, and Arroxy keeps every capability it had, telling the user plainly what they give up.
- Host offers the tools a package manager or the PATH put on the core's computer as the user's own, its search running none of them, and names the command that installs one only while Arroxy's own can't run (`found-tools.ts`, "The user's own tools found"; `install-commands.ts`, "The command that installs").
- **The offers of a found tool and of the command that installs one reach only the core's own computer:** the front leaves them out of everything it sends any other device (the contract's `ownComputerOnly`).
  The offer, `use_found_tool` on the core's record, is the same edit as choosing the file, so its dry run tells the cost; a task that failed `no_tool_for_platform` or `tool_refused` offers each found file of its tool with its Retry in one edit, `use_found_tool_and_retry`, while the user has set none of their own.
  A tool Arroxy can't set up always has a notice on the core's record naming it (`tool`), and clients group a tool's notices by `tool`, never by a message parameter, so a tool with no row, such as one with no build for this computer, has them too.
  `install_tool` is a no-call action: the desktop app opens a visible terminal that runs it at once and stays open, where the user answers any prompt, and the CLI prints it with where to run it.
  Arroxy never runs it (`install-commands.ts`, "Arroxy never runs a package manager itself").
  Why: the user who just installed a tool in the terminal the app opened finds it offered when they come back.
  A file Arroxy made, or one with the mark Windows gives what comes from the internet, is never offered: nobody installed it. WinGet marks what it installs as trusted, so that is. The user can still choose any file themselves.
- **Open starts the computer's own opener on a done task's file, for a client on the core's own computer only:** the edit's `open` on a task, or on a result, whose file it opens once its task is removed, offered as `open_file` (in the contract's `ownComputerOnly`), is answered `not_opened` with its reason from any other device, and for a task that isn't done or a file that isn't there.
  The core decides what is opened, never the client: `@arroxy/os/opening` opens only a file, by its real path, of a kind on an allow-list that an app only shows or plays, and never a network path; a folder, a program or any other kind is revealed in the file manager instead,
  which selects it and never runs it, even a package kind such as `.pkg` (`not_opened` as `shown`), and nothing that runs is ever started.
  Host starts the system's own launcher (`open`, `xdg-open`, Windows' shell) and reads its exit: a file no app takes is revealed, and a dry run asks the same policy through an opener that starts nothing.
  On Linux, where the opener may type a file by its content, the type it acts on (`opening.ts`, `xdgType`) must be one an app only shows or plays (a usual picture, not a drawing such as SVG or PostScript; not XML or a playlist), or the file is only revealed, so a site-written `.txt` that starts with `#!` is never handed to what runs scripts.
  A Linux computer with no display answers `failed` rather than let `xdg-open` start `$BROWSER` or a text browser, and an atomic edit holding an `open` is refused, since it starts a program no rollback takes back.
  The desktop app's window sends the same edit as the CLI.
  Open with… (`open_with`, the edit's `open` as `ask`) keeps every one of these rules but the type Linux's opener would act on, since nothing starts by it.
  The computer itself asks the person at its screen which app opens the file: Windows in its own window, Linux through the desktop's portal, and macOS, which has no such window, in one of Arroxy's with the apps it registers for the file (`opening.ts`, `chooserFor`), in the person's language (`words.ts`).
  The report says only that it asks (`asked_on_screen`), since no system tells what was picked, and nothing is remembered: which app is the usual one stays the system's setting.
  No client is given the apps or names one, so no agent picks a program for a file a site wrote, and a client needs no menu that differs by system.
  Why: a paired phone must not make the computer open files, while every client on the computer reaches Open once, through the contract.
  Ruled out: the shell opening files for its window alone, which left the CLI and MCP without it, a CLI-side opener, right only on the core's own computer, and for Open with… a list of apps in the contract, whose ids each open would check again and which Windows and the Flatpak can't give.
- **Engines spawn only through Host's spawner,** a `Spawner` service the `engine` package defines; an engine never sees a PID.
  Every tool on the list runs in its own process, which the spawner starts, never inside the daemon.
  Each spawn belongs to the Effect scope of the step that started it, a Sites attempt or a Media step, and closing the scope stops the process tree with its grace; the module running the step names it (`SpawnScope`), and the start after a crash kills what a crashed daemon left (`spawner.ts`).
  Why: without native code nothing ties a tool's process to the daemon, and an engine that had to report its PIDs could forget.
- **The core touches files only through Host's file service (`files.ts`),** which runs every call off the event loop; lint keeps `node:fs` out of the rest of the core.
  A call holds one of the daemon's file threads until its drive answers, and with every one held no file is read or written on any drive, so the daemon starts with 16, not Node's 4 (`FILE_THREADS`, `packages/os/src/environment.ts`), and at most half of them are given to flushes at a time, not counting one whose caller gave up, whose thread stays held until its drive answers.
  Calls on a drive that has stopped answering fail at once instead of taking more, but those begun in the seconds before it is known as silent stay held, so many downloads to silent drives at once can still stop the daemon until one answers.
  A call's `Offline` (`files.ts`, `Offline`) holds the step that made it on its folder, never fails it, and Library releases nothing it journaled on it: a delivery's next try, or the next start, settles it.
  A finished file waits for its drive instead, however long, and is never made again because the drive gives no answer (`files.ts`, `finish`; `media.ts`, `keeping`): only the OS can tell a slow drive from one that left, and a file made again has as much to write.
  Once the write has run for 10 seconds, its row says that it waits for the drive to finish writing, and so does any other download that drive gives no answer to meanwhile, in place of the folder being offline (`drive_writing`).
  A share that died as it wrote says the same while the OS lists it and hasn't ended the write, to the others for two hours at most, so they are still offered another folder.
  The data folder, the app's install and the OS's own files go through the same service without the guard, since the data folder is never on a share (Daemon); `@arroxy/os`, which clients share, and the manifest's tar reader reach only those.
- **Host knows a drive by a key of its own, and the core records every path on a user's drive as that key and a path within it** (`host.ts`, "Folders and volumes").
  A folder choice under a point a volume was seen mounted at, with nothing mounted there now, follows that volume to where it is mounted now, as its results' files do (Library); so do a task's work folder and the paths Library's journals record, so a drive mounted again elsewhere keeps its partial downloads and pending deliveries.
  A folder choice, a work folder or a journal on a volume that isn't mounted is offline, held and kept, never read as gone, and nothing is made on the volume under it.
  Library always waits on a drive change: a change, or a volume that answers again, wakes every step held on an offline folder and every delivery Library holds for its drive, even one that came between the delivery's attempt and its wait; and Library tells whatever shows a result on a volume that came, went or moved that it changed (`library.ts`, `runChecks`).
  Why: a drive mounted again elsewhere keeps its results present and its folder choices, another disk at its old mount point never makes them not found, a stale mount-point folder never takes a download onto the system disk, and a returning drive's downloads go on within seconds (a mapped drive or folder mount's within a minute), on every OS alike.
- Each task has its own work folder, hidden inside the folder it delivers to, or for a result's own work in the data folder, which Tasks deletes once nothing needs it (`tasks.ts`, "A task's work folder, hidden").

## What Arroxy asks by itself

What Arroxy asks or tells a person without a press: who sees it, when it comes, what ends it, and whether it comes back.
A vote's question is here too, though a press opens it, since it asks before something leaves the computer.
What one download asks is in Questions, and what holds one is in Waits.
Any other question that follows a press belongs to its screen (DESIGN.md, "A question may stop asking, unless something would be lost or leave the computer"), and so does a line about what that screen shows, such as links just copied or a site's sign-in that can't be read.

**From the core, to every client.**
One answer, in any client, ends what can be answered, for all of them, and it stays ended over restarts.
Everyone means the window, on a line at the top of Downloads, under All, unless the table says otherwise, the CLI (`arroxy queue show`), and an agent that reads the queue.

| What it says                                                                                                                | Who sees it, and where                                                                                                                                                                                                                                                         | When it comes                                                                                                           | What ends it                                                                                                   | Does it come back?                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Choose what comes over from your earlier Arroxy** (`updated_asks`)                                                        | Everyone; in the window, the first step of first start                                                                                                                                                                                                                         | The first run on a computer that has old Arroxy's data                                                                  | Bringing over what is ticked, or Start fresh                                                                   | No                                                                                                                       |
| **Arroxy can now bring over more** (`old_data_asks`)                                                                        | Everyone                                                                                                                                                                                                                                                                       | The first answer left Explore's sign-ins undecided, or came in a release that couldn't bring them or old downloads      | Its answer; for the sign-ins, one given on the core's own computer                                             | No; `old_data_came` then says what came, until dismissed, and once more if something then fails, or comes over after all |
| **Where should downloads go?** (`download_folder_unanswered`)                                                               | Everyone; in the window, a step of first start                                                                                                                                                                                                                                 | The first run, unless the import brought old Arroxy's folder                                                            | An answer, or any device finishing or skipping first start                                                     | No                                                                                                                       |
| **Open Arroxy when you log in?** (`start_at_login_unanswered`)                                                              | Everyone; in the window, a step of first start                                                                                                                                                                                                                                 | The first run, where a login can start Arroxy                                                                           | An answer, or any device finishing or skipping first start                                                     | No                                                                                                                       |
| **Read what Arroxy is for** (`terms_unanswered`)                                                                            | A person's own client only; in the window, a page of its own over everything, or first start's last step before Done                                                                                                                                                                             | The first run, and the first run of a version that asks on a computer that had Arroxy before                            | I understand there, `arroxy terms`, or `ARROXY_TERMS` where a server's owner sets it                   | No                                                                                                                       |
| **Allow anonymous usage reports?** (`usage_reports_unanswered`)                                                             | Everyone; in the window, a step of first start too                                                                                                                                                                                                                             | The first run where the law wants a yes first or the place is unknown, or later, when a newer tools list adds the place | Allow, Don't allow, or the switch in Settings                                                                  | Only after a yes given before reports said what was used (`usage_reports_uses_unanswered`)                               |
| **Anonymous usage reports are on** (`usage_reports_on`)                                                                     | Everyone                                                                                                                                                                                                                                                                       | The first run in the United Kingdom and Switzerland                                                                     | Keep them on, Turn usage reports off, or the switch in Settings                                                | Only after a yes given before reports said what was used                                                                 |
| **Enjoying Arroxy? Tell us what works and what doesn't** (`feedback_ask`)                                                   | A person's own client only; in the window, a card in the sidebar, or a line in Downloads while the sidebar is closed                                                                                                                                                           | The 10th finished download, the 100th, then every 100th                                                                 | Not now, or feedback sent, also up to 30 days before it comes                                                  | Yes, at each next milestone, without end                                                                                 |
| **Enjoying Arroxy? A star on GitHub helps** (`star_ask`)                                                                    | As for feedback                                                                                                                                                                                                                                                                | The 25th finished download                                                                                              | Star on GitHub, or Not now                                                                                     | After Not now, once more, at the 250th; after Star on GitHub, never                                                      |
| **A tip about something Arroxy can do** (`tip`)                                                                             | A person's own client only; in the window, a box above the downloads or a bubble on the control it is of, there as Downloads opens                                                                                                                                             | Once a day at most, from a new person's second day; after an update, first one about what it brought                    | Show me, Got it, its feature used or read about, or the end of the day it was shown on; New, not the day's end | No                                                                                                                       |
| **Downloads are done. The computer sleeps in a minute** (the queue's `sleepAt`)                                             | Everyone; in the window, a bar over its screens in the place of the update's, and a notification while no Arroxy window has the keyboard or a video fills it, and the window itself where the system shows no notifications, or on a Mac, which doesn't say when it shows none | Sleep when done is on and the queue is done for now (Waits, "Sleep when done")                                          | Cancel in any client, something going on again, or the sleep                                                   | Each time the queue is done again, while Sleep when done is on                                                           |
| **Arroxy {version} is available** (`update_available`)                                                                      | Everyone; in the window, a bar over its screens and an item in the sidebar, and the starting screen when a start is stuck                                                                                                                                                      | A newer version is out                                                                                                  | × or Dismiss ends it for that version; the sidebar's item stays                                                | With the next version                                                                                                    |
| **Arroxy {version} didn't download** (`update_not_downloaded`)                                                              | Everyone; in the window, the same bar and item                                                                                                                                                                                                                                 | An Install whose download failed                                                                                        | The next Install, a newer version, or the core's next start                                                    | With each failed download, but not in the bar once × closed it for that version                                          |
| **You now have Arroxy {version}** (`updated`), with What's new                                                              | Everyone                                                                                                                                                                                                                                                                       | The first run of a new version, never of a new install                                                                  | Dismiss, or finishing first start when it has nothing more to say                                              | With the next version                                                                                                    |
| **Aurora is back**, or **is now a theme here** (`aurora_back`, `aurora_offered`)                                            | Clients on the core's own computer                                                                                                                                                                                                                                             | Once, for a person who came from old Arroxy before this one had Aurora                                                  | Its button, Dismiss, or picking another look                                                                   | No                                                                                                                       |
| **Arroxy runs your own yt-dlp**, or another tool (`own_tool`)                                                               | Everyone                                                                                                                                                                                                                                                                       | A person set their own file for a tool                                                                                  | Going back to Arroxy's own                                                                                     | Each time one is set                                                                                                     |
| **Your Telegram bot stopped working**, or you stopped it (`telegram_key_gone`, `telegram_bot_taken`, `telegram_bot_stopped`) | Everyone; in the window, its entry in the sidebar has a dot too                                                                                                                                                                                                                | Telegram takes its key no more, another program takes its messages, or the person stopped it there                      | Putting it right, or Dismiss, which leaves the dot                                                             | With the next such trouble                                                                                               |
| **Arroxy stopped in the middle of a reset**, with what it reset and what it didn't (`reset_finished`, `reset_not_finished`) | Everyone                                                                                                                                                                                                                                                                       | The start that finished the reset                                                                                       | Dismiss, or another reset                                                                                      | After another reset that was cut short                                                                                   |
| **A tool, the tools list or the database is in trouble** (`tools.ts`, `host.ts`)                                            | Everyone; under Needs you too where only a person can mend it                                                                                                                                                                                                                  | The trouble                                                                                                             | The trouble ending; there is no Dismiss                                                                        | With each new trouble                                                                                                    |

**On one device alone.**

| What it says                                                               | Where                                                            | When it comes                                                                                               | What ends it                                                | Does it come back?                                                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **First start** (`welcome`)                                                | Over the whole window                                            | The first window a person opens on a device                                                                 | Finishing or skipping it                                    | No                                                                                                         |
| **Want Arroxy in {language}?** (`language_offer`)                          | First start                                                      | Arroxy isn't in the device's language yet, and the core takes votes                                         | Asking for the language, Dismiss, or the end of first start | No; Settings goes on offering it                                                                           |
| **Its profile was removed, so it uses another** (`device_profile_removed`) | Downloads, on a line at the top, under All                       | The profile a device used is removed, but not in that device's own window, which says so at the press       | Dismiss, picking a profile, or bringing that one back       | With each removal                                                                                          |
| **What a vote sends**                                                      | The window, before a vote goes                                   | A vote for a feature or a language                                                                          | The vote, or Not now                                        | Before every vote, until one goes with "Don't ask again" ticked; Settings, This computer turns it back on  |
| **Arroxy keeps what you sign in to here**                                  | Explore                                                          | The first time Explore opens                                                                                | Got it                                                      | No                                                                                                         |
| **Arroxy is still running**                                                | A notification                                                   | The first time the window closes to the tray                                                                | Being shown                                                 | No; on a Mac once more, if macOS's own question about notifications covered it                             |
| **Arroxy's shortcut is taken**                                             | A notification                                                   | The keys can't be taken                                                                                     | Being shown                                                 | For other keys, when the shortcut is turned on again, or when the app starts or connects to its core again |
| **The computer didn't go to sleep**, or **Sleep when done was turned off** | A notification                                                   | The computer refused to sleep, or the app lost its core and finds Sleep when done off once the core is back | Being shown                                                 | Each time it happens                                                                                       |
| **Something needs you**                                                    | A notification, unless notifications are off                     | A download or a notice that needs a person                                                                  | Being shown                                                 | For a new reason or a new try, and once at each start of the app                                           |
| **Arroxy's core isn't answering, or couldn't start**                       | A dialog, and the window's starting screen with the same buttons | The app can't reach its core                                                                                | Its buttons; for a core that hung, also its answering again | Each time it happens                                                                                       |
| **Usage reports wait for an answer, or are on**                            | One line in a terminal, after the first `arroxy add` of a day    | While one of the usage reports notices above stands                                                         | An answer to that notice                                    | Each day until then                                                                                        |

- **One question holds what the window adds: whether a person has read what Arroxy is for** (`terms.ts`; the text is the client package's `terms.ts`).
  Until a person has once said "I understand", a download added since in the window waits (`terms_unread`), as does one from the app's tray or hotkey or from the phone web app, which shows the same page.
  It is taken and looked up, so none is lost and what would fail it shows then; the steps that make something wait, as before a start time, and nothing but the answer passes them, neither Start now nor Try now.
  Tasks answers this hold itself, beside a start time's, so a step that waits never reaches its site's gate.
  What was added before the core first asked goes on, with what a list added then still finds (`host_heartbeat.terms_since`): a person was told nothing of a wait when they added it.
  A link that was only looked up by then is new once it is downloaded, by its add's Download or its own answer (`tasks_adds.taken`), and counts as added by the client that took it (`taken_client`).
  What works on a file the person has, such as a conversion, its subtitles or its transcript, is no new download and goes on.
  Following a list isn't built; once it is, the entries it finds wait like every download of the client that followed it, however old the following.
- **What any other client adds starts right away, and the note says once what using Arroxy means** (`terms_note`).
  The core tells them apart by the client each add keeps (`tasks_adds.client`), by a list of the clients that show the page, so a new kind waits only once it has the page and is added: the CLI, an agent, the browser extension and a chat bot never do.
  Read as each step is offered, the rule also starts what an earlier core left waiting.
  The note comes with the report of the first add by each such kind of client, while nobody has answered: an agent reads it among the report's notices, with nothing to answer, the CLI prints it on stderr, or has it in the report with `--json`, and a client still to come shows it in its own way.
  The daemon's log has it once too, for whoever runs a server.
  `host_terms_noted` keeps who had it, so neither a restart repeats it nor an agent that came first takes it from the person at a terminal; a script and a person there are one client.
  Why: a person should know what Arroxy is for before its window downloads for them, and a notice nobody has to press is one nobody reads; but a script, a server or an agent has nobody at hand to press anything, so a wait there only breaks what worked.
- **The answer is the setting `terms`,** one for the whole core, kept with when it came, which text it was given to (`TERMS`) and through which client.
  Any client but an agent's gives it, the window's page or `arroxy terms`, and so does `ARROXY_TERMS=understood` in the core's environment, which an older core ignores; from then on nothing waits and no note comes.
  It stays on the computer: no usage report, count or mark tells of it, the diagnostics leave out that it is missing, and Reset Arroxy keeps it.
  An agent can't give it: over MCP the write is skipped as `terms_unconfirmed` without `termsOk`, which the adapter sends only for a person's yes to a form that holds the whole text; where the host shows none, the skip names `arroxy terms`.
  No button and no printed command gives the answer without the text: the window covers itself with the page, and the command the CLI prints for it is the one that shows it.
  `TERMS`, the number of the text, is kept so that a change of its meaning can ask again, in the window alone; nothing asks again yet.
  Ruled out: a check in Sites or its gate, which knows a site's reasons and not who asks; a mark on each download, for which an update would write every row; and an answer per device, which a server has none of.
- **Nothing else waits for an answer.**
  Until one comes, downloads go to their usual folders, nothing starts at login, nothing comes over from old Arroxy but its no to usage reports, and where reports ask first, none is sent before the first answer.
  Why: a person who came to download one thing gets it, and a core on a server with nobody to answer works.
- **First start goes first, and the import goes first in it.**
  First start covers the window, so none of the window's lines, cards and bars above shows until it ends, but the language offer, which is part of it.
  While the import's question is open, the folder, login and usage reports questions are held back, since the import may bring the folder and a no to reports; what is still open comes in the same record as its answer.
  The notice that reports are on isn't held back, and the second import question holds nothing back.
- **After first start, everything that stands shows at once,** in the core's order (`front.ts`, `queueRecord`, then `host.ts`, `noticesFor`): a reset that was cut short, the database, usage reports, feedback or the star, tools, What's new, then what is left of old Arroxy.
  Before them stands that this device's profile was removed, which only the device's own record tells.
  The update has its own bar, which gives way to the last minute before sleep.
  Only feedback and the star take turns.
- **Feedback and a star are asked one at a time, feedback first, and only of a person.**
  The star waits until the feedback ask is answered and one more download has finished, so a feedback ask nobody answers holds the star back.
  An ask left unanswered past its next milestone is the same ask with a new number, never a second one.
  Closing the feedback form unsent answers nothing, and neither ask shows while that form is open.
  A vote answers nothing either, though it goes the way feedback does, since it says nothing of Arroxy as it is.
  Feedback sent by oneself answers an ask that would come within 30 days, since asking someone who has just written reads as not having listened.
  A download counts once, when it finishes: never a list, a file made again, a duplicate, or Download again of one that counted.
  The core keeps the count and the answers, so a second device neither starts over nor asks again.
  Only the window and, once there is one, the phone web app get them, by a list of the clients allowed, so a new kind of client gets none until it is added; the CLI, agents and the diagnostics never do.
  A core with no feedback address asks neither: only a release build has one, and a core in development, in a test or run from source isn't anyone's real use.
  Why: an agent can't answer for the person, and nagging a script is noise; two asks at once is nagging, and feedback is what the maintainers most need; after an answer the next ask waits for the next time the person uses Arroxy; Arroxy can't see a star, so asking on could ask someone who already gave one.
- **One tip a day, and never one of what the person already does** (`tips.ts`).
  The core holds the one list of tips, in the order they are told, and what was told and used, so a second window neither starts over nor tells more.
  A tip's day is spent only once a client says it showed (`tipShown`): a window in the tray, or one that holds the tip back for a line only it knows of, wastes none.
  It gives way to every download that needs the person and to each notice they can answer or dismiss, which spends no day either; one with a place of its own, or that may stand for good, holds none back (`tips.ts`, `apart`), or that person would never see a tip.
  A tip whose feature a later release than the person's last one brought is New: it comes first and stays over the days until it is answered, since nothing else tells them.
  A tip of what shows only at times, such as the queue by site while downloads wait, or only on some computers, as the browser extension where a browser here can have it, is passed over until then, so it holds no later one back.
  `show_tips` is the only way to turn them all off, and a tip's own buttons end that one alone, so a later feature still gets told.
  What was used is kept apart from the usage marks, whatever the person said of reports, and never sent: the queue's record tells a person's own client, and no agent, report or diagnostics reads it.
  Ruled out: a record of its own for the tips, since a tip gives way to what the queue's record holds and every window reads that one already; and the day spent as the tip is read, since a window reads the record while nobody sees it.
- **A no to usage reports stays a no.**
  Every answer writes the one `usage_reports` setting, so all clients answer alike.
  A yes is the person's alone: an agent's over MCP is skipped as `reports_unconfirmed` without `reportsOk`, and put to the person as its change of the route is ("An agent changes how Arroxy connects"); the question stands until they answer, while an agent's no, which only sends less, is taken.
  Old Arroxy's no counts as one, so its person is never asked (Updates, "The import from old Arroxy waits for the user's answer").
- **A failed update's notice carries the offer's Dismiss** until one client used it.
  The window's bar shows only a notice that has one; the CLI and agents still read the failure.
- **The import asks a second time only about old downloads and Explore's sign-ins:** never about settings and profiles again, and its answer touches nothing done here since.
- **First start is the core's: its own questions stand on the queue's record for every client until one answers each, and a `welcome` notice on a device's record lists the steps its window walks.**
  The core's own questions (`first-start.ts`, `coreQuestions`) are the import, the folder and the login: each a notice of the queue's record whose actions answer it, an agent's call as a person's.
  A person's window (the app's renderer, later the phone web app) opening on a device whose first start was never opened starts that device's first start, once; the CLI's and an agent's sessions start none.
  A window asks the core's questions that stood when its first start opened, so an answer given there, or by another client meanwhile, never takes a step from under the person, and a device whose window opens after they ended is asked only its own choices (language, look, its profile, the tray, copied links, the shortcut, notifications).
  The notice's params list the steps in order and the core's own choices asked within them (`first-start.ts`): an open import is the only step until it is answered, Bring over leaves what is new plus a step for each group of settings left unticked, Start fresh walks the whole list, and a usage reports step, and the last, what Arroxy is for, stand only while each waits for an answer.
  Skip the rest goes past every step but that last one, and closing the window there answers nothing: first start opens again.
  Dismissing the `welcome` also ends What's new when nothing but Dismiss is left on it, since Done showed its report;
  one that still offers to choose the sites that read a browser's sign-ins stays, and so does one that tells of old downloads or sign-ins still coming over or that failed, or of a site to sign in to again, and one with the notes of releases before the running one, which Done doesn't show.
  Why: every client lists the same steps and asks the same questions, so an agent sets Arroxy up with no window and a window never asks again what an agent answered; and a step the user can't take, such as starting at login where no user can lift what stops it, never shows.

## Updates

- **The core's record reports the available update to every client,** from Host's update check of the feed the install names (`update.ts`), on the queue's record, in the hello and in the answer to `update`.
  Which package the install is says how it takes what the feed lists, decided by one function in `@arroxy/os` (`installKind`) from the daemon's own binary, files and environment, which the `arroxy` command and start at login read too.
  A package takes it from the app, by its manager's command, by moving Arroxy into Applications or by the download link (`update.ts`), and a client shows one step: the command, else the move, else the link.
  While none is offered, the queue's `updateCheck` says what the latest look found, a feed listing nothing newer or no feed answering, so no client reads a missing offer as up to date on a network that blocks the feeds, and `updateLookedAt` when, so an answer hours old isn't read as one of now.
  The core looks at its start, about every hour, each wait drawn anew so installs never ask together (`looks.ts`), at once when the route changes, and when a person asks (`look_for_update`): the window asks as Updates and tools opens, so it has no button for it, and within ten minutes of an answered look asking again does nothing.
  Why: every package reads the feed, so its users hear of a new release, as old Arroxy's did, yet only some can replace themselves, and one function means the update, the command and the login item never tell the packages apart differently.
- **Host reads a list of feeds in order: GitHub's latest release, then the shipping feed on our host (`RELEASE_FEEDS` in `packages/core/src/feeds.ts`), and takes the release's file from the feed that answered.**
  A release's `app-update.yml` names only the shipping feed, `updates.arroxy.com`; the order lives in that list, which the core reads for an install whose feed is in it.
  Any other install, such as a CI, dev or test build's, reads its own feed alone, so it never reaches the real releases.
  Host moves on only while a feed can't be reached or lists no file for this OS, a 404 for a release GitHub took down included; one that lists a version settles the look, even one older than the next feed would list, and a feed other than the one the offer came from never lowers it.
  A later release can add a feed to the list or change its order.
  Install reads GitHub's file from the listed version's tag folder (`releases/download/v<version>/`), since its latest-release folder, like our host's unversioned file names, serves whichever release is newest when asked.
  A copy that fails its check has the feeds looked at again before its next try, so a release published since the look is offered rather than the download ending damaged.
  Why: GitHub serves the files at no cost to the project, while our host's bandwidth is paid for; our host keeps updates coming when GitHub can't serve them, as after a takedown, and its CDN, which some countries' providers throttle, is no longer the only way in.
  Moving on past an older version, or taking it from another feed, would let a lagging feed downgrade the offer, make it flap and delete the copy downloaded for it.
- **Windows' portable version never updates itself, and says so:** Windows won't replace a program's file while it runs.
  Of a newer release it offers two ways, each with an action of its own, `switch_to_installed` and `download_new_file`, and refuses an `update`, so no client can show or do one there.
  The switch downloads the release's installer, which the app runs once the core has let go of the data folder, as an installed app's update does; both versions keep everything in the same folder, so nothing is moved.
  A client asks the person first, since Arroxy is an installed app from then on.
  The new file goes into the computer's Downloads folder under its version's name, never in the place of a file there, for the person to open.
  The portable waits for its installer's end, so where Windows stops it or it fails, the portable opens again and says that nothing was installed (`portable.ts`).
  The feed lists the portable file in a list of its own, `portable:`, never in `files:`.
  Its file stays where the person put it, so a portable that finds Arroxy installed for this user, as new as itself or newer, opens that one and ends before it starts a core.
  Why: every Arroxy released before, old Arroxy included, installs an `.exe` that `files:` lists; and an old file opened out of habit would run an older core on the data the installed one wrote, and take start at login back.
- **The shipping feed holds only a full release, never a pre-release:** it is filled once a release is made the full one (`.github/workflows/feed.yml`), and the step that fills it refuses a pre-release.
  A release goes out as a pre-release first, for the checks on its published files, so no check before it is made full can read it from the feed.
  For some minutes after, the feed still holds the version before, and an install that reads it alone hears of the new one later.
  A bad release is taken back by making it a pre-release again, so GitHub's latest is the one before, and filling the feed from that one by hand, the only way an older release gets on it, so an old one made full again takes nobody back; an install that took it stays on it until a newer one, since Flatpak goes to no older version by itself.
  Why: a Flatpak reads our host alone, never GitHub, and software centres update by themselves, so whatever the feed holds is out for all of them at once.
  Ruled out: a mark in the feed's files that their release is a pre-release, which neither the versions already out nor Flatpak would read, and a second feed for the checks, since installs read only the shipping one, so it would prove nothing about them.
- **What's new shows the notes the build ships, for every release the person missed, on every client, in the person's language.**
  The notes are written as one plain-text fragment per change in `release-notes/next/`, so open branches never conflict.
  A release assembles them: each release's structure, which notes it has under which kind, goes into `packages/core/src/release-notes.json`, and their words into the core's own catalog (`packages/core/src/locales`, under `notes.<version key>.<slug>`), where the translation pipeline finds them pending like any catalog's strings.
  The core imports both, so they reach every package and every client offline, with no file read at run time, which the app's bundle has none to read from.
  The `notes` record carries the running version's notes and each release after the version told (`told_version`) and before the running one, newest first, with the running version's page; once What's new is dismissed, or on a new install, only the running version's stay.
  After an upgrade from old Arroxy, whose `told_version` names no version, it is one list under the running version (`release-notes.ts`, `unreadNotes`): every release's highlights up to the running one, newest first, then the running version's own fixes and notes.
  An earlier release's fixes mend what these people never met, whether its notes still hold is recorded nowhere, and a highlight of something old Arroxy had, marked `oldArroxyHad` in the structure, is no news to them.
  Someone who updates again before dismissing What's new gets that list anew for the version now running, since until a dismiss the core can't tell what they have read.
  A release is a stable version: a pre-release's changes are its release's notes, so the assembling script refuses one.
  The `notes` ref takes the language the client shows, and the core words the record in the best of the languages it has the notes in, by the one rule the catalogs use (`@arroxy/contract/language`), else English, and the record says which it answered in, so a client can tell a person that the language they asked for isn't one the notes are in; a note a translation lacks keeps English's.
  Each client shows that one record: the window in its side pane, the phone web app through the same window, the CLI as `arroxy notes show`, and an agent by `get`.
  The text is plain and shown as it is, so no client parses Markdown; each kind's heading is the clients' catalog.
  The release build refuses to make the draft of a version whose notes are missing or empty in the commit (`release-notes.ts check <version>`), so no tag names a release that What's new has nothing to show for.
  Releasing makes no model call: the maintainer translates a release's notes with the pipeline as for any catalog change, and a language the core ships notes in is one more catalog it imports (`release-notes.ts`, `shippedNotes`).
  Why: a person who skipped three releases read none of their changes when What's new only opened the newest release's web page, and a page on the web shows nothing offline or to a phone with no route to it.
  The notes are a record of their own and not carried by the `updated` notice, whose line rides every read of the queue and goes once dismissed, while the notes are several releases of text that a client reads when it shows them and that stay readable as the way back; the notice keeps its `release_notes` action, which leads to them.
  The notes' words are in the core's catalog and not in a client's because the core owns which text a record carries, a CLI, the window and an agent all read it, and the core must word it offline in the language asked.
- **What an offered update brings is its release page's own What's new, or its Fixed where a release of fixes alone has no other news, read live from GitHub, in English.**
  A look that finds a newer version also reads GitHub's list of the newest releases (`releases.atom`), on the user's route, and takes that version's page from it (`offered-notes.ts`), again once a day while it is offered: the list is hundreds of times a feed's size, so words mended after a release may take a day to reach those who read them before.
  An install that reads a feed of its own, such as a test build's, reads the list beside that feed, so it never reaches the real one.
  The page is a network's text: the core makes plain lines of it, a heading, a point or a paragraph, some with first words that stand out, within a size, and follows no link; the page's address it makes from the version.
  The page is read before anything of the look counts, so an offer and its notes come at once and nobody can install one whose look goes on.
  A page that doesn't answer in 10 seconds keeps back nothing but these lines: the update is offered, downloaded and installed without them.
  A client that shows them may have the core read a page it has no lines of (`readOffered` on the `notes` ref), and its answer waits for that read: the window does on each showing, so its Try again is a real one, which the looks' few tries a day couldn't give.
  Every other read of the record answers from what is held, so What's new never waits for GitHub.
  They are on the `notes` record as `offered`, marked as a site's text, and not on the queue's record, which is sent at every change.
  The window shows them on the update's buttons and in Settings, the CLI in `arroxy notes show`, and an agent gets them with the notes.
  Why: the running build can't ship the notes of a release made after it, and read live the maintainer may still mend the page's words after the release.
  Two ways were ruled out: carrying the text in the feed files, whose bytes are fixed once the release gate has tested them, and GitHub's API, which answers one address only 60 times an hour, so people behind one VPN would use it up for each other.
  They stay in English, since translating them would hold up each release; once updated, What's new tells the same in the person's language.
- **On a desktop the app installs an update only when the user picks Install, and relaunches through Quit,** on every OS alike.
  Install is the queue record's `update` action, with which the core downloads the release file the feed lists for this OS on the user's route and checks it (`update.ts`).
  Once the copy is ready, the core's own computer offers `restart_to_update`, and the app installs that copy (`updater.ts`).
  Quit, showing first what the queue's `ifStopped` marks as costing an update's restart too (`onUpdate`), drains the daemon before the installer runs silently and relaunches the app; a daemon that hasn't let go of the data folder within a minute, or whose lock can't be read, gets no installer: the app quits and the downloaded update stays offered.
  On macOS the installer first unpacks and checks the whole app, which takes a slow Mac minutes, so the app waits that long before it gives up; an install that fails opens the app again, where the update is still offered.
  Why: a signed build can replace itself on every OS, so there is one update path and no brew call from the app, and no running download loses the binary it runs on.
  The core downloads, since only it goes out on the user's route, a proxy with a password included (`docs/adr/0011-every-request-on-the-users-route.md`), and it already decides which install updates how.
- **The import from old Arroxy waits for the user's answer, and only reads old Arroxy's data folder.**
  Creating the core's database brings nothing over but one setting: the hook the daemon passes `openDatabase` for a new database records old Arroxy's folder and the install's age in Host's upgrade record, within a time limit, so it can't stop the core starting,
  and keeps usage reports off where old Arroxy had them off, or its file can't be read, whatever the answer, since a user who said no there never said yes here.
  Only a user's app on the user's own data folder asks for it (`--old-arroxy`), and the core then looks in old Arroxy's usual folders, which it computes itself, the daemon's environment keeping the user's config folders for it; a dev or test core is never asked, so it never reads a real user's old Arroxy.
  Until the user answers (What Arroxy asks by itself), the core runs on its own defaults; the `import` record shows what old Arroxy's file would bring now, by groups of settings and by profile, and one `edit` of it answers with what the user ticked.
  The answer reads the file again, then writes what is ticked and the record of the answer in one transaction, which finds the question still open or writes nothing, so it runs at most once, from any number of clients.
  An answer whose settings can't be read or written then brings nothing and leaves the question open, since what stops it, such as a locked file, may pass; only an old Arroxy gone since ends it.
  What the user already changed here stays theirs.
  What it writes and leaves behind is in `old-arroxy.ts`.
  An old proxy no request can go out on, such as a SOCKS4 one, still comes over: what needs the network then waits as `proxy_unusable`, since leaving the proxy behind would send every request out directly.
  Old downloads and the sign-ins made in old Explore are groups of the same question that the answer only decides: they come over after it, in the background, from a record that outlives a restart, and the `import` record then says how each went (`old-data.ts`).
  A group is offered only by a core that can bring it.
  Each old download becomes a task and, where it had a file, a result, under keys that follow from its old one (`old-downloads.ts`), so a bringing cut short goes on where it stopped and adds nothing twice.
  A finished one is done on its old date; its file is checked but never read, and one gone from its drive is recorded as not found, so it can be found again.
  Its picture's link comes with it, so a client that shows the row gets the picture as any other, and the import itself asks no site for anything.
  One on a drive that isn't there, even one this core never saw, is recorded on that drive (Host's `volumeNamed`), so it reads offline until the drive is back, or, where the drive has another name or letter since, until the user points at one of its files, which brings back all of them.
  An unfinished or failed one waits paused, so nothing goes out until the user resumes it, with the quality its row names as its own choices, else its profile's; a cancelled one stays behind.
  Explore's sign-ins are live accounts on this computer, so only an answer from it decides them, and brings them only by name: any answer from another device, and one of everything that doesn't name them, leaves them undecided, to be asked about there.
  One thing comes over later without a question: the Aurora look, for a person who answered in a release that had no Aurora theme, since it was theirs and a release took it away.
  The first start that knows Aurora reads the old style once, gives it back only where they brought their settings and have picked no look here since, and says so in a notice that can undo it (`old-look.ts`).
  The desktop app copies the sign-ins from old Arroxy's folder into Explore, whose push takes them to the core, since a push from anywhere else would be replaced by Explore's next one.
  Before the yes only cookies' names, hosts and expiry are read, in place, so no copy of a live sign-in is made; the question names a site only where a cookie its rule says holds a session is there, and says of any other only that there are some, since a cookie also shows where someone merely was.
  An account signed in to in this Explore, at a site whose sign-in Arroxy knows, is never mixed with an old one: the copy leaves out the cookies of its site and of its account's other hosts, decided once, before the first cookie is set, so a copy cut short is finished rather than taken for a sign-in made here.
  At any other site Arroxy can't tell a sign-in from a visit, so the copy sets each cookie Explore lacks there (`exploreRules.ts`, `cookiesToTake`), since leaving out every site visited here would lose the sign-ins of most.
  Old Explore's ad blocker, zoom and last page come with the sign-ins, each only where nothing was set here, and the last page, which says where someone was, goes to no log or report.
  Once the copy is in, the core asks each site that can say whether its sign-in still stands, and the report names those that need a new one; it promises only that a sign-in came over, never that the site will keep it.
  The sites of old sign-ins go to the person's clients alone, never to a log, a report or the diagnostics.
  The question opens only where Host's upgrade record kept old Arroxy's folder, so wherever it is open the `rollback` record is too, and every client says beside it that old Arroxy's settings stay as they were, the CLI naming `arroxy rollback show` for going back; a change that narrows `rollback` narrows the question with it.
  Why: an old list can hold thousands of downloads, and no answer or start may wait for them; the new profiles differ enough from old Arroxy's that a user should see what each becomes before anything is written, and choose; a question kept in Host's record asks again after a restart and never twice once answered.
- **What old Arroxy downloaded counts as had even where its list no longer names it, whatever the import's question was answered** (`old-files.ts`).
  Its list held only what the person hadn't cleared, and it left out a playlist's videos by the files in its folder, named by their ids.
  So the first list listed has the core look once in the folders old Arroxy downloaded to, by names alone, in the background and one folder at a time on each drive; it changes nothing there.
  A file whose name ends with the id of a list's entry becomes a result with no task, once it is seen to be there, and every rule about results then holds for it; the import, where it brings that download later, takes the result over.
  A list waits two seconds in all for this, however slow the drive.
  Why: a person who updates and adds a playlist again would else download what they have.
  **Ruled out:** a second rule in `had`, which reads the names itself, since a gate, a count, a mark and a playlist would each have to agree with it;
  recording every file as it is found, since a name says an item's id and not its site;
  bringing the files into Downloads as finished, which refills the list the person cleared.
- **Going back to old Arroxy is explained, never done.**
  Where the core's database was built beside old Arroxy's folder, the `rollback` record gives the steps for this install's kind (`go-back.ts`), which every client shows the same:
  what stays as it was, what to undo here first (Start at login, the `arroxy` command), the file of old Arroxy's last release, 0.7.4, for this kind with what keeps a package manager from bringing this release back, the 0.7.4 banner's trap, and how to remove this Arroxy.
  The core downloads, installs and removes nothing; the controls the steps name are the person's to press.
  Why: old Arroxy installs where this one is, under the same app id, so what this one set up that names its path would start old Arroxy, and running an installer for the user is a step no one asked Arroxy to take.
- **Packaging:** Windows is x64 only, so updates from old Arroxy stay x64 to x64.
  Release 1 must install over old Arroxy: its updater reads this repo's releases and follows their channels by version, and an Electron build packaged with electron-builder is what it installs as is.
  Release 1's macOS build is signed with a Developer ID Application certificate and notarized, which replaces the ad hoc signature, so Gatekeeper opens it after its one question for an app downloaded from the internet, and its disk image can update itself; old Arroxy's builds stay as they are.
  Windows stays unsigned.
- **gallery-dl is one of the core's two downloaders, on in every package,** set up from the manifest like any tool: upstream's newest stable, as the one wheel its author signs the checksum of, packed with a pinned Python for each platform (`scripts/tools/pins.json`), on Windows python.org's own, whose programs are signed, since Smart App Control refuses unsigned ones it doesn't know.
  Why: a second downloader beside yt-dlp keeps the engine interface and the core honest about more than one downloader; and a new version changes one signed file, the same on every platform.
  Ruled out: upstream's standalone builds, which leave out an Intel Mac and Linux on arm64, are signed only for Windows and Linux, unpack themselves at every start, and bundle libraries whose sources would have to be found anew for each.
- **Chromium's sandbox is dropped only where a probe finds it blocked:**
  the AppImage's and the tar.gz's launchers (`tarGz.ts`) pass `--no-sandbox` only where `unshare -Ur true` fails, as on Ubuntu 24.04 on, where AppArmor blocks unprivileged user namespaces, and the tar.gz's only where no setuid `chrome-sandbox` of root's stands in for them;
  elsewhere the app keeps it, the menu entry never passes it, Explore stays on with no warning, and the Flatpak stays sandboxed (zypak and bwrap).
  Why: every Electron AppImage on Ubuntu runs this way, and a page still needs an unpatched Chromium flaw to escape.

**Ruled out:**

- Turning Explore off, or warning, where Chromium's sandbox is blocked: it takes the main sign-in path from most Linux users.
  Reopens if unsandboxed Electron apps on Linux are attacked through the pages they show.

## Security

- **Each side proves it knows the token without sending it, the daemon first,** with an HMAC over both sides' nonces, and the token never goes in argv or the environment.
  Why: after a crash, any local process can take the dead daemon's published pipe name, and a client that sent the token first would hand it to an impostor.
  Remote clients add their own kinds of proof, such as a paired device's token, without changing the frozen handshake (`docs/adr/0003-frozen-handshake-one-contract-number.md`).
- **A browser runs the same handshake over a WebSocket on loopback,** on a port the daemon picks at each start and names in the hello to a client proved with its token, carrying the same lines as the socket, accepted only with a loopback `Host` (against DNS rebinding) and the renderer's own `Origin` (the contract's `RENDERER_ORIGIN`).
  The shell computes its webview's proofs, so the token never enters a page; any other browser, on this computer or another, uses the remote transport, whose stable address keeps its origin, pairing and installed app across starts.
  Every other local client uses the socket or pipe.
  Why: a browser gets the same proof, startup state and `stop` as every client; loopback is open to every account on the computer, so no page may carry the token; a port picked per start lets each user's daemon, and a dev daemon, run side by side; and only the shell's webview, which learns the port from the shell, sees it change.
- **Playback is served on the same loopback server under `/play/<id>/`,** where the id is 128 random bits given only to the session that asked, ending with that session or its look-up; the server takes only a loopback `Host` and answers CORS for the renderer's own `Origin` alone.
  A leaked id plays one video, which may be one the signed-in account can see, to any local process or web page that also knows the port, until its session ends, and reaches nothing else.
  A file on the disk is played the same way (`file-play.ts`), one at a time for a session: a leaked id reads that one file, until its window plays another, stops or closes, or the file leaves, and never another file put in its place. Only a person's own client on the core's computer gets one.
  A playback answers at most 12 requests at once and cuts a response that stalls for a minute, so a leaked id cannot flood the site with reads that skip its limits.
  A session may play a task again only every 2 seconds (`play_too_soon`), so one session can't restart the same playback in a loop of index reads outside the site's own request limits.
- **The browser extension does only what is named,** in one module the front asks on the way in and on the way out (`extensionMay.ts`):
  a call, or a key at any depth, it doesn't name is refused whole as `not_for_extensions`, and an answer keeps only the fields it names, never a path.
  It sees and changes only the downloads it added itself, and changes one only by a press: an action's code, which the core finds on the record as it stands and sends with the call it composed.
  Of the person's own settings it reads one, the quick profiles they chose on the device its session is, for its short list of profiles.
  Of a list it added it also reads the entries and answers which to keep; any other question is answered in the app.
  A link to this computer or its network, by how its address is written or by a public address this network has, is refused unless the page it stands on is at that same host, and one whose public name leads there always is; the name is looked up only where the request would go out directly.
  That bounds what a page can trick a person into, not a changed extension, which writes the page itself, nor a name that answers slowly or otherwise the next time, nor a site that redirects into this network, which the downloaders' tools follow by themselves: what a downloader then asks at home goes to no site, as with any link a person pastes.
  Where big files are taken over, a page can cause such a request without a press.
  Of a sign-in it hands over one site's cookies, bounded in number and size, those of other hosts dropped, and learns what became of its own, never whether another source signs the site in, but where a download of its own asks to use that one; without a press of the person's it hands over only what the core asked for.
  A press in a page takes one video (`AddFacts.oneVideo`): a link that turns out to hold several things, or a file, downloads nothing, since a page may have tricked the person into the press.
  A link pressed in the browser's own menu, which no page can press, takes the one video or the one file it leads to.
  A download the browser began, which it offers where the person chose that (`AddFacts.tookOver`), is a look-up of one link first, with the size and the ending the browser says its file has, and is kept as its site serves it, byte for byte, whatever a profile makes of a video; its link is the last address the browser was led to, held to the same rule of local addresses.
  The core alone says whether Arroxy has that file (`TaskRecord.tookOver`, `browsersFile.ts`): whether the link gives one of that size and ending, whether Arroxy has part of it, of the size the site itself named on that very fetch, since a page to sign in may stand in the file's place for a program without the browser's sign-in, and whether it has all of it.
  Where the core can't tell, it says nothing, and the browser keeps its download.
  A file that needs a sign-in stays with the browser too, also where Arroxy has one: the look-up waits for the person's yes (Sign-ins), and the extension lets go of it, since they asked Arroxy for nothing.
  The extension goes by that answer alone, and lets either copy go only once the other is whole, of the size the browser named as it began (`takeover.ts`): the browser's waits, paused, while Arroxy's goes on, and Arroxy's waits, paused, once the browser's goes on again.
  Where a paused download may not go on, as in Firefox's family, the browser's goes on beside Arroxy's until that has part of the file, and is cancelled then, so from there Arroxy's is the only one.
  Turned off, the browser is told to go on and the extension gives its permission back at once; Arroxy's stays paused, and its record says why (`browser_goes_on`).
  Chrome cancels what it is closed with as if the person had, so a cancel first seen after the browser began anew counts as a broken download, and Arroxy's goes on.
  Why: a copy that only goes on can still break, or come back as a page where its link worked once, and no one could tell in time; the price is a paused row in the browser's list and, after a way back, bytes fetched twice.
  Size and ending tell no two files apart that are alike in both, so a site that serves Arroxy something else of the same size isn't noticed.
  A page where the button stands can see that the extension and Arroxy are there, and how high its menu is, since their frames have to lie in the page; never a download, a link or a sign-in.
  A page can learn that Arroxy is open where big files are taken over: it starts one from its own server and sees the second request, which can't be avoided.
  Of a list it takes nothing by itself, only what the person picks of it in its own window.
  What it added and hasn't ended, and what it added in the last minute, have limits, each list's entries counted, and its adds and answers go one at a time, so none slips past a count another is about to change.
  The person's setting turns it away whole, which ends its watches too.
  Why: every other client ships with the core and runs as the person, but an extension updates on its own, lives beside every site the person opens and may come back from a store changed, so what it could do at worst is the core's to bound.
  Ruled out: trusting the extension to hold itself to less, and a list of what it may not do, which the next field added to the contract would pass.
- **A site open in Explore gets nothing from a local address:** what its page asks of this computer or a device beside it is refused without a question (`localGuard.ts`).
  A page the person opens at a local address, such as a router's, works.
  Its WebRTC to an address written as a number is refused by Chromium's own check, which Arroxy switches on (`chromiumLook.ts`); that check doesn't see where a name leads, nor a device's public address.
  Why: a site a person downloads from has no business with their devices, and Chromium's check of every other request, which asks the person, isn't one an Electron app can use.
- **A page in Explore does nothing outside itself that the person didn't just ask for.**
  A window it opens is Arroxy's own (`explorePopup.ts`): framed, on the screen, its site in its title, and only within 5 s of a click or key in the page, one for each, so a sign-in window that comes a moment after its click opens.
  A download begins by itself on the same terms, one for each press, and so does one at an address the person asked for; any other waits under the toolbar for the person's word.
  A site that asks for a certificate of the computer's gets none.

**Ruled out:**

- Asking the person, as Chrome does: the question would only teach them to press Allow.
  Reopens if Electron lets an app use Chromium's check.
- Looking up every name before its request goes, over https too: Chromium shares no such look-up with the request, so nearly every request would cost two, and the answer would still be what to check.
  Only a request that does more than read is held for one there, once for each site it goes to.
- Clearing Explore's whole cache when a name turns out to lead to a local address: only what was kept of that name can speak for it, and Electron drops one origin's files alone.
