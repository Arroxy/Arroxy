# Glossary

Arroxy's words, one meaning each, for code, docs and messages. A plain word is the idea; a word in backticks is an exact name as it appears in code, the contract, a file or a command. What these things do, and the rules they follow, is in the code's interface comments, `ARCHITECTURE.md` and `docs/adr/`.

## People

**maintainer**:
The person who owns the repo and makes the decisions `CONTRIBUTING.md` reserves.

**user**:
A person using Arroxy to download things.

**agent**:
A user's agent driving Arroxy through the CLI or MCP.

**agent host**:
The app an agent runs in, such as Claude Desktop, Codex or Grok Build, which starts `arroxy mcp` once the user adds Arroxy to its MCP servers.

**old Arroxy**:
The app released before release 1.

## Processes and clients

**core**:
The one component that owns all product state, the queue and the engines.

**module**:
One of the core's nine parts, each owning its tables and its knowledge: Sites, Sign-ins, Media, Planner, Library, Tasks, Dispatcher, Settings and Host. Capitalized, such a word names the module: Library is the module, the library what it records.

**front**:
The core's thin layer that implements the contract, routing each ref to the module that owns it and building the views that span modules.

**daemon**:
The process the core runs in. "Core" names the role and "daemon" the process; at runtime they are the same thing.

**data folder**:
The per-user folder that holds the daemon's database, its lock, the discovery file, the sign-ins and the shell's Electron profile.

**dev daemon**:
A per-checkout daemon with its own data folder and socket path.

**shell**:
The desktop app's native part (Electron): windows, tray, hotkey, clipboard watch, Explore, native dialogs and the updater.

**Explore**:
The shell's built-in browser, where a user browses sites and signs in to them.

**Downloads panel**:
The list of Downloads beside Explore's page, in the same window: the same filters and rows, with a download's details inside it. It stands on the right, or on the left where the device's preference says so; beside the site, which narrows for it, or over it, by another.

**Watch screen**:
Explore's own page of one video: what its site page says of it, Arroxy's player of its watch look-up, and that look-up's Download.

**tray**:
The app's icon in the Windows notification area, the macOS menu bar or a Linux status area.

**renderer**:
The desktop UI, a web client of the core, run in the shell's webview or in a browser on a computer.

**phone web app**:
The phone's UI, an installable web app with its own layout, built on the same `client` package as the renderer.

**Coming**:
The sidebar's group of features Arroxy plans but has not built, each opening a preview page, in stages that say how near it is: Soon (the release after this one), Planned (a later release) and Later (no date; some not decided yet, which their pages say).

**vote**:
A user's thumb or "I want this" on a coming feature, or "Ask for {language}" for a language Arroxy has no words for: one report to the maintainers that the core sends as feedback, naming the feature or the language alone, once, only after the user's yes, which they may give once for all votes on a device; in the CLI and MCP, running the command is the yes.

**log**:
The lines of what Arroxy did and what went wrong, such as a download that failed, trouble one waits on or a tool that was set up, which a person can read, copy and post: they name sites, never a title, a link, a file or a folder. The core's own log is another thing, for the people who work on Arroxy, and holds what sites and tools said.

**tip**:
One or two sentences in Downloads, over its list or on the control they are about, on something Arroxy can do, one a day at most, each told once; _New_ when an update brought what it tells of. What a person used, which decides it, stays on their computer. _Avoid_: hint, which is the small text under a control.

**usage mark**:
One thing's name in a usage report, saying it was used on a day, never how often: a way in, a feature, a setting changed from what Arroxy ships, or an agent app; or saying what sort of thing a finished download made and, of a file, its type off a fixed list, that a download failed and by what sort of cause, that the first start was finished or old Arroxy's settings brought over or left, or that Arroxy asked for a star or for feedback that day, or that the person said yes.

**app**:
The desktop app as shipped: shell, renderer and the daemon, which it starts or adopts.

**client**:
Anything that talks to the core: renderer, shell, CLI, MCP adapter, phone web app, browser extension, Telegram bot.

**Telegram bot**:
A bot the person makes at Telegram and connects to their Arroxy: it takes links they send it and writes back about their downloads. It answers that one person. _Avoid_: assistant, channel

**webhook**:
A web address of the person's that the core calls as a download ends or needs them. _Avoid_: hook, which would run a program

**browser host**:
The program a browser starts so that Arroxy's extension can talk to the core.

## The contract

**contract**:
What clients and the core exchange: the frozen handshake, then the Effect Schema definitions served with `effect/rpc`.

**transport**:
How a client reaches the core: local socket or named pipe, a loopback WebSocket, remote HTTPS, SSH tunnel, native messaging.

**session**:
A client's connection to the core, opened after the handshake.

**ref**:
What a contract call names: one record by its key, or a set of one record type by `where`.

**intent**:
A one-time request an `edit` carries beside a record's spec, such as a want, `tryAt`, an answer or `retry`, which acts once and is never part of the spec.

**action**:
A code and one contract call, with the `revision` of the record it was read from: a view's button, or a notice's or failure's fix.

**event**:
A sequenced change the core emits on `watch`.

**area**:
A part of Arroxy a release can turn off whole: the media library's browsing, transcripts, search in transcripts, or the YouTube frontend's Arroxy view. One that is off reaches no client; what it keeps is still stored. _Avoid_: feature, which an area holds several of.

## Sites and what they serve

**site**:
A service Arroxy downloads from, such as YouTube or Bandcamp, with all its hosts; a link no known site claims belongs to the generic site for its host. Arroxy's own sites are the fixture site, the fake one tests and dev cores use; the local site, for files on disk that come from no known site; and BitTorrent.

**site page**:
What a site shows at one address for a person to browse, such as a channel's videos or a search's results, as Arroxy reads it: rows of links, never an offer.

**following**:
The lists a person keeps up with, each marked by Follow channel; Subscriptions join the same list. _Avoid_: followed, which names a moved file Library found in its new place; Follow alone where a profile's Follow could be meant.

**reader**:
The code in Sites that reads a site's pages, one per site, anonymous. _Avoid_: engine, which gets or makes files.

**sign-in**:
A site's account cookies and tokens as the core keeps them.

**place**:
Where the browser extension added a download, or read a sign-in, from: one container or profile of one installed extension, by a random name of the extension's own.

**identity**:
Who a downloader's attempt goes out as: anonymous, or with its site's sign-in.

**route**:
The network path requests take: directly, through a proxy the user typed, or like this computer, through whatever proxy the computer's own settings name at each request (as a VPN app's system-proxy mode sets it), and directly where they name none. Like this computer is what Arroxy ships.

**proxy app**:
A program on the computer Arroxy runs on that serves a proxy there for other programs, such as Clash or v2rayN; Arroxy knows one by its answer on a port such apps use, never by name.

**site proof**:
A token a site demands of every client, such as YouTube's PO token.
_Avoid_: token, which names the handshake's and pairing's

**embed**:
A web page's video or track served by another site, as a blog's YouTube video; the page's site is the link's, whose profile applies, and the task says which site the media comes from.

**item**:
One thing a site serves under one id of its own, such as a video, a track, a post with several images or videos, or a torrent, known by its site and that id. It has parts, entries or both.

**part**:
One piece of an item: a media part, such as a video's picture or sound, one of a post's images or a book's file, or a subtitle track.

**image**:
A still picture: a photo or graphic a site serves, such as one of a post's images, or a screenshot a person attaches. A video's own picture is its picture, never an image.

**list**:
An item with entries, such as a playlist, a channel or one of its tabs, an album or search results.

**entry**:
One place in a list, leading to an item or to another list; one item can be several entries.

**format**:
One encoding a site offers for one or more of an item's parts, such as a 1080p VP9 picture stream, an Opus sound stream, or a 360p stream that carries both.

**picture size**:
What "1080p" names: the height of the smallest 16:9 frame, turned the way the picture is, that holds it. A wide film at 1920×804 and a portrait video at 1080×1920 are both 1080p. A cinema size counts as the TV size beside it, 4096×2160 as 2160p. The core works it out, and the height limit, labels, file names and the check of what arrived all use it.

**offer**:
What an input turns out to hold, as its probe reports it in Arroxy's terms: the item's id and own link at its site, its title and catalog fields, whether a sign-in is needed, its parts with their formats, its entries, and the outputs that can be made.

**catalog fields**:
What an item or a list is, such as an album's artist and track or a show's season and episode.

## Engines and tools

**tool**:
A program the core sets up, updates apart from Arroxy's releases and runs, such as yt-dlp, FFmpeg or BgUtils. An MCP tool is always called that, never a tool alone.

**engine**:
The code that does a step's work behind one of the engine interfaces, a downloader, a processor, a hearer or a translator, usually by running a tool.

**gated version**:
A tool's version that the tools list gives only to the Arroxy releases that meet its conditions, such as one that breaks something in an older release.

**downloader**:
An engine that gets files from the internet, such as yt-dlp or gallery-dl.

**order**:
The downloaders that have a turn at a site's links, best first, by what a link names and the identity it goes out as, measured and kept as data beside the tools' pins.

**turn**:
One downloader's attempt at a probe in its site's order, and what it answered when it didn't read the link; the turns before a probe's last attempt are kept with it.

**processor**:
An engine that makes outputs from what a task already has, its files or its catalog fields, such as FFmpeg, `vibe-server` or an NFO writer.

**hearer**:
An engine that writes down speech as lines with their times, and guesses the language spoken, such as tinyasr.

**translator**:
An engine that translates a text's lines, such as tinytranslate.

**attempt**:
One try at a step with one engine, ending in success or an error; a downloader's attempt also has an identity and a route. Strategies the engine tries inside it, such as yt-dlp's player clients, are not attempts.

**attempt epoch**:
A task's attempts from its add or a restart (a Retry, a subscription's check, Start over) until the next restart.

**resource**:
What a step uses up while it runs: the network, link lookups (probes, and a download's thumbnail and subtitles), the CPU, the GPU or upload.

**slot**:
The place a running step takes in its resource; a resource's slots limit how many of its steps run at once.

**pacing**:
The limits Arroxy puts on its requests to a site: downloads at once, the pause between look-ups, and look-ups an hour. A person may set their own, for a site, for one account there, or for all other sites, those Arroxy has no numbers for.

**gate**:
What Arroxy keeps of one site: whether it lets Arroxy in, until when not, how much of the pacing is used, and who waits. People read "limits".

**site's history**:
What a site answered each of Arroxy's latest requests, the newest first: when, as whom, for which download, and until when it closed.

**line**:
Those that wait at a site for the same thing, such as its look-ups signed out: what holds one of them holds all.

## Adds and tasks

**add**:
One stored request that gives the core one or more inputs, each of which becomes a task, with a profile, the choices it sets, its client's facts, a want and a schedule (once, unless it is a subscription).

**caller's look-up**:
The look-up a client that shows no paste makes, such as `arroxy plan --look-up` or an agent, held by the session that made it: the core removes it when that session ends, and a second one replaces only that session's first.

**search**:
An add's input of some words and the site's search they go to, which takes that search's link; what it finds is a list of kind search.

**name**:
Words that stand for one video or song, such as a line of a pasted list of songs: a search that takes the one result that fits them, and says so where the person should check it.

**song list**:
A file that gives names of songs: a table with a column of titles, as Exportify saves a Spotify playlist, or the playlists in the copy of their data Spotify sends a person, alone or in a ZIP.

**look-up**:
An add, marked so in its facts, that a client makes to show what a link holds before any choice.

**paste**:
One look-up add of the links a user pasted together.

**copied links**:
Links the clipboard watch offered that the user hasn't taken yet, a lone one in an empty link box, any more in a row under it: Open takes them as a paste of them would be, and nothing is looked up before it.

**watch look-up**:
The look-up of the one video Arroxy's own player plays, which the core removes when the session that plays it ends; a device keeps one for each of its sessions beside its paste.

**live stream**:
A video its site is still broadcasting.

**interactive add**:
An add that sets `"*": "ask"`, or a look-up.

**subscription**:
An add whose schedule repeats, with one input that names a list, such as a channel, and a start, the date before which it takes no entry.

**check**:
One repeat of a subscription, which restarts its add's list task. Alone, the word never names a CI step or a test.

**task**:
One input (a link, a search's included, or a file on disk) turned into the result its choices describe, from add to done, failed or cancelled.
_Avoid_: job, which means a CI job or a Windows Job Object

**origin**:
The list a task came from: the list's task, the list's site and id, and the entry's numbers in it, one level per list when lists nest.

**entry decision**:
What one add decided about one entry: kept, its task made with it or soon after, or turned away and why.

**walk**:
One pass of a list's task over its list and the lists it keeps in it, in one attempt epoch.

**step**:
One stage of a task, with its own status, progress and resource: the probe, which finds out what the input offers; for a list, its entry probes and the screen of its entries; the fetch; Media's passes, which make or change files; the delivery, which moves finished files into their folder; and seeding. An engine's own phases inside a step, such as a downloader's fixups of a stream the site served broken, are not steps.

**work folder**:
A task's own folder, where its steps make its files before the delivery.

**output**:
One thing a task makes, such as an item's media, a subtitle track, a thumbnail or an `.nfo`, or a list's own file, such as an album's cover. The main output is the one the task is for, made of its kind's parts; the others are extras.

**result**:
The files that hold one copy of an item, such as a video with its subtitles, as the library records them.

**copy**:
A new result an action on a finished download makes beside its source, from the source's file, when the action cuts, drops or re-encodes a stream; it records the results it was made from, and the source stays as it was.

**remake**:
An action on a finished download that changes only how its streams are packaged (container, embeds, tags, cover, chapters, SponsorBlock), making the result's own file again and sending the old file to the OS trash. What users read calls it making the file again.

**library**:
What Arroxy records beyond the task history: each item's results, every list a task found, and what it learned about each, such as an item's catalog fields or that it was removed at its site.

**Library**:
What a person sees of the library: each thing it has files of, once, by itself or inside a list, newest first. Capitalized as the screen's name; in the code's own docs it names the module.

**hold** (of a list):
That a list's add kept a thing, so the Library shows it inside the list; it ends when the list is moved to the trash, never when the list changes at its site. _Avoid_: on its own where a step's hold, a wait, could be meant.

**go on with**:
What the Library offers to play next: a thing left midway, or, in a list such as a course or an album, the part left midway, else the next. A list offers one part at a time, and is taken off the offers until any of it is played again. _Avoid_: resume, which a paused download does.

**Take over**:
What Arroxy does with a big file the browser had begun to download, where the person chose that: Arroxy downloads it in the browser's place, and the browser's own goes only once Arroxy has all of it, or in Firefox part of it. _Avoid_: move, since the download begins anew; catch.

**Take out**:
Hiding a thing from the Library while its files stay; it shows under Taken out until Put back. _Avoid_: remove, which takes files or a download's row.

**own folder**:
A folder of videos or music a person added to the Library, on the core's machine. Its files show there, and Arroxy never changes anything in it. _Avoid_: look-in folder, which Arroxy searches for its own downloads; a list's own folder, which holds what the list downloads.

**course** (of a folder):
A folder inside an own folder, or the own folder itself, that the Library shows as one list, each video in it a lesson. Arroxy takes a folder for one by its numbered names; the person can make any folder one, or none. _Avoid_: playlist, which a site has.

**section**:
A folder right inside such a course, with the lessons in it; so too a list that another list holds, as its page shows it. _Avoid_: on its own for the sections of Downloads, where the screen isn't clear; chapter, which is a part of one video.

**document** (of a course):
A file such as a PDF that lies among a course's lessons in an own folder and shows with the lesson, the section or the course it goes with. _Avoid_: found file, which is a video or music; attachment; material.

**found file**:
A video or music file of the person's own that Arroxy reads and never changes, with the subtitle files beside it: one in an own folder, or an opened file. It is no result: Arroxy didn't make it. What it says by its own subtitles is its transcript.

**opened file**:
A found file the person opened by itself. It stands under Your files on Transcripts, beside those of own folders, until they take it off, the file staying; it doesn't show in the Library, and doesn't count as had.

**Sync**:
Looking through an own folder for new, changed and gone files, which only a person starts.

**Move to trash**:
Sending a thing's files, or those that only a list brought, to the system's trash, after a question that lists what goes and what stays.

**chip**:
A button over the Library or Downloads that shows only one sort of thing, such as Videos or Music.

**transcript**:
What an item says, as text with the time each line was said, made from the subtitles an item comes with, or by Arroxy from its sound. The library keeps one of every subtitle track a download takes, so a search finds the moment something was said.

**translation**:
A transcript made from another one, line for line and with its times, by Arroxy's own model or a service. It outlives the one it was made from. _Avoid_: the site's machine-translated captions, which Arroxy doesn't keep as a transcript.

**text model**:
A model Arroxy gets and runs on the core's computer, to make transcripts from the sound or to translate them. _Avoid_: AI model, which a service has.

**service**:
What answers for an AI: an agent program the person has, an app that runs models on their computer, or a company's by their own key. A second account of a program is a service of its own. Arroxy has none of its own.

**answer**:
What a service wrote about one file's transcript: a summary, a reply to a question, or an explanation of a word or line. It is no transcript, and no search finds it. _Avoid_: a question's answer, which a person gives to Arroxy.

**chat**:
The questions a person asked about one file, with their answers. A file has one; New chat forgets its questions and keeps the summary.

**ready question**:
A question one press asks in a chat, by a button with a name of its own: Arroxy's, such as Key points, or one the person wrote.

**note**:
A video's own Markdown file in the folder the person picked, such as an Obsidian vault, to which Arroxy adds what they save, or write themselves at a moment of it, and changes nothing. Arroxy reads it back to list them.

**Transcripts**:
The page that finds what a user's videos say: it lists those with a transcript and those without, and searches transcripts, names and descriptions. Capitalized as the page's name; the code calls its screen `transcripts`.
_Avoid_: Studio, for this page.

**Studio**:
The page where a user will make a new video, such as one with subtitles burnt in. It isn't built yet: it stands locked where it will be, and a user can vote for it there.

**passage**:
A paragraph of a transcript with when it starts and ends, broken where the speaker pauses: what reading a transcript answers with.

**lyrics**:
A song's words, timed line by line where they can be, from the song's own site where it serves them, else looked up at a lyrics site by the song's title, artist and length, and kept in its tags and in a file beside it.

**spoken language**:
The language an item's sound is in, as its downloader or its sound tells it; the language a transcript made as a file is in.

**duplicate**:
A task whose item already has a result of the kind it wants, in a state its duplicates choice or its subscription's rule skips, or a found file of that kind. An action's task is one only of a copy that would be the same file made from the same result.

**Add it again**:
What a user answers when Arroxy says a link they add is already in Downloads, another task waiting for it or downloading it: the add goes ahead as another download, which makes another copy whatever its duplicates choice says. Without it, Arroxy leaves the link out and points to the task already there. An entry's Add it again, for a video its list left out, makes a copy too.

**Find it**:
Asking Arroxy to find a result's file that isn't where it recorded it: the core searches for it now, or the user points at the file.

**relocate**:
What Arroxy does when a result's file left the place it recorded: it records the file at the place it now is.

**look-in folder**:
A folder Arroxy searches for a result's file that left its place: a folder a result was delivered under, a list's own folder, or one the user added.

**volume**:
A filesystem Arroxy has seen mounted, such as a disk, a USB stick or a network share, under a key of the core's own that a result's files record and the core matches it by when it mounts again, wherever it mounts. While it isn't mounted, its files are offline.

**drive**:
The name a person knows a volume by, which an offline file says it waits for: the last folder of where it was mounted, such as Media for `/Volumes/Media`, or a Windows drive's letter, such as `E:`.

## Choices

**choice**:
Something a task's result depends on, such as the library type, the kind, the quality, the folder or which entries, which each layer leaves unset or sets; `ask` is a value, which makes it a question. A choice is user-set when the user set it in any layer, built-in when only a picked built-in profile's own value gives it, and Automatic otherwise, which is no value of its own.

**layer**:
One of the six places a choice can be set: Arroxy's shipped values, the user's defaults, their defaults for a library type, the profile, the add and the task.

**setting**:
Something the core or a device keeps between tasks, such as the download speed limit; never a task's.

**Reset Arroxy**:
What puts Arroxy back as it first was, in the parts a person picks: settings and defaults, own profiles, sign-ins, the downloads list. Never downloaded files or the library.

**speed limit**:
How fast downloads go at most. The setting is for all downloads together, shared out among those that run; a download's own, which a list or an add gives the downloads under it, holds within that share.

**theme**:
The colours a device's windows take, by a name such as Ocean; a device has one for while they are light and one for while they are dark. Whether they are light or dark is a preference of its own, called Light or dark, never the theme. One, Aurora, also has a moving sky behind its windows' glass.

**accent colour**:
The one colour that marks what is active, such as the main button, a link or a selected row: the theme's, or one the user picks in its place for every theme.

**contrast**:
How strongly a device's words and borders stand out from the page, in five steps from Softest to Strongest; every step stays readable.

**glass**:
How much a device's windows let through of the light behind them, in four steps from Off to Maximum, whatever the theme. Off is the flat window. A pane of glass is one surface of such a window; the pane that opens beside a list is the side pane.

**profile**:
A saved, named set of typed choices describing the result the user wants, in Arroxy's terms rather than any engine's, holding only the choices it sets, kept as versions.

**Profiles for links**:
The list, a page of Settings, of which profile a link gets when no one picks one for it: the first of its lines that fits the link.

**line** (of Profiles for links):
One entry of that list: what links it is about and the profile they get. A site's; a kind of link's, music or podcasts; Everything else, which is the device's own profile; and, for a link whose profile takes nothing of it, Only pictures and Only sound. A line that is off keeps its profile and passes its links to the next.

**site's profile**:
The profile in a site's line, kept by the site apart from its sign-in. Set on the list, or by using a picked profile for the site's links under the add bar.

**quick profile**:
A profile a device keeps on the add bar, beside its own, to be picked with one press: up to three, pinned by the person in the picker or on Profiles, kept as the device's `quickProfiles`. Until they pin or unpin one it is Audio only, or 1080p video where the device's own is Audio only.

**profile group**:
A named group the profiles are sorted in, such as Video or For TVs, the same on every client. Each profile is in one: the one the user put it in, else the one it starts in. Arroxy's own groups, the starting groups, always exist, and the user may rename and move them; the user makes, names, moves and removes groups of their own. Never "group" alone where a set's `groupBy` group could be meant.

**pin**:
The version a task reads its profile's and the user's defaults' layers at. What a person pins is a choice (pinned choice) or a profile (quick profile).

**pinned choice**:
A choice that leads every choice editor, on every client, and that Just this once offers; in Settings the pinned ones have a page of their own. An editor starts with a few, the starting pins, which follow what the download makes; the user pins others, unpins any and puts them in order, and only what they changed is kept, as the setting `pinned_choices`.

**panel block**:
One of the parts of the Choose first panel that a person puts in order on each device, which the window calls a block: a kind of format, such as Picture or Subtitles, Part to download, the pinned choices, or a section of the other choices. Every choices editor has its sections in that order; the device keeps it as `chooseOrder`.

**Just this once**:
The button by the profile, on the add bar, on Watch and in Explore, and what it opens: the pinned choices, and any other already changed, to change for the links at hand alone, while the profile stays as it is. What is changed there is a one-time change.

**kind**:
The choice of what a task's main output is and the parts it is made from: video, audio only, picture only (video without sound), images, documents, files, subtitles, a transcript, or everything, which is `as_served` (every media part the item has).

**file** (the kind):
What a link leads straight to that is no video, sound, picture or document, such as a disk image, an app or an archive, saved as it is under its own name. A document is a kind of its own, and a post's attached archive is one of its documents.

**sort of file**:
What a link's own file is, by its name, or by what its site says of it where the name doesn't tell: a document, a disk image, an app, an archive or other. Clients show it as the file's icon and words, and never guess it.

**library type**:
What a user is building from their downloads, such as music, shows, manga or pictures, the way a media server types its libraries; General is the fallback.

**question**:
What a task asks a user, or their agent, about a choice set to `ask`: whether a link means its item or its list, how many of a list's entries, which entries, which files, which formats.

**answer**:
A reply to a question.

**how many**:
How many of a list's entries a download keeps, a number or all; the first ones in the list's order, each taking a place.

**preselection**:
What a question's answer is before anyone changes it, the suggested one; for a list, the entries its filters leave in, as many as its how many has places for, those not listed yet included.

**also keep**:
An entry of a list an answer keeps beside its preselection, taking none of the how many's places; the opposite of leaving out a preselected entry, which still takes its place (`--also` and `--but`).

## Waiting and ending

**want**:
What the user wants of a task (go, paused, now or cancelled), of an add or of the queue (go or paused).

**wait**:
Why a task isn't moving, one reason at a time: an open question, its want (paused by itself, its add or the queue), its step's hold, or its turn; or, while its look-up runs, that the site has stopped answering it.

**start time**:
The time an add names before which none of its downloads starts; its links are still looked up at once.

**done for now**:
The queue with nothing running and nothing Arroxy starts by itself due within the hour, a start time always counting as due; not Done, the section of ended downloads.

**Sleep when done**:
The queue's switch that puts the computer Arroxy runs on to sleep once downloads are done for now, after a countdown of a minute any client can cancel; offered only while the app on that computer is open, and off again after each sleep, once that app is gone and at each start.

**hold**:
What the module running a step answers when the step can't start or go on, such as a cooldown, a missing sign-in, a folder offline or full, or no free slot: a code, when it lifts, and what gets past it.

**cooldown**, **block**:
The hold on every step at a site on one route after the site turns Arroxy's requests away until it lets up: a cooldown when it asked Arroxy to slow down, a block when it refused the network itself, as many sites refuse a VPN's, a proxy's or a data centre's address. Waiting or Try now's trial may get past either; a block also lifts on another network, and never by signing in.

**bot check**:
A site asking whether Arroxy is a bot, in its own words. It closes the site for a while to whoever it asked, those who go signed out or one account, and look-ups that may use an account that isn't closed go on with it.
_Avoid_: captcha, a page's own challenge, which holds the one download

**new link**:
Another address of the same file, which the person gives a download whose own link stopped working, so that it goes on from what it has, or was refused before the file was found.
_Avoid_: replacing the link, mirror

**start over**:
Downloading a file from its beginning again, what was kept of it deleted: by itself where the site of its own link can't continue it or changed it, else by the person's press.

**trouble**:
What holds a waiting task, or what a failed one failed with, about the one site, tool, folder, route or resource it names: tasks with the same trouble wait on the same thing and take the same fix, so Downloads says it once.
_Avoid_: reason, which names why an entry was turned away; group, which names a profile group

**lane**:
One of the Dispatcher's three ways to a ready step's offer: now, question or turn.

**Needs you**:
The section of Downloads holding the tasks that need a person to act.

**finished part**:
What Downloads shows below the tasks still to come: the finished and cancelled ones, a list's as one row.

**paused**:
Stopped by the user, whether or not it had started, to go on later.

**Pause downloads**, **Resume downloads**:
The queue's own pause, which also holds links added later, and its way back, which lifts no other pause.

**Resume all**:
Lifting every pause an add or a task holds, offered while the queue goes.

**cancelled**:
How a task ends when the user cancels it, rather than pausing it or letting it finish.

**start now**:
Running a task beside the queue rather than in its turn.

**Retry**:
The `retry` intent on an ended task, which restarts it in a new attempt epoch.

**Try now**:
Letting a step's next attempt through a backoff or a cooldown now, or past a wait whose end nothing tells Arroxy, as when the site lets an account in that it refused.

**trial**:
The one step Try now lets through a cooldown at a time, whose end decides for every step the cooldown holds: it succeeding ends the cooldown, the site asking to slow down again or refusing the network again starts it again, longer, and an error or no answer leaves it as long.

**error**:
A code with parameters for something that didn't succeed: an attempt, or a call the core refuses.

**failure**:
How a step ends when no attempt or hold is left, so a person must act: a code with parameters and the actions that fix it.

**What Arroxy is for**:
The short text a person has to have read once, on this computer, before anything they add in the window downloads: what Arroxy is for, that they are responsible for what they download, and that Arroxy can't check it for them. Their answer is "I understand", given once for the whole core in the window, and as well by `arroxy terms`, in the form an agent's app shows, or by whoever runs a server; the README's Terms say it at length. What is added anywhere else doesn't wait for it: there a short note says once what using Arroxy means. In code, `terms`, and the note `terms_note`.
_Avoid_: consent, licence agreement, "I agree"

**first start**:
The steps a new device's window walks a user through once, and the core's own first-start questions (the import from old Arroxy, the download folder, starting at login), which any client answers, an agent's too, and which stand until answered or until a device has finished its first start.
The core lists a device's steps in its `welcome` notice; finishing or skipping dismisses it.

**notice**:
Something a user should know that didn't stop anything, such as a choice the result couldn't honor, an extra that wasn't made, a fallback that was used or a duplicate: a code with parameters and the actions that apply.

**release notes**:
What changed in a release, written for the people who use Arroxy: one plain-text note per change in `release-notes/next/`, assembled at a release into the structure and the catalog the core ships, and shown by What's new, the `notes` record, for the running version and each release a person missed; to someone who comes from old Arroxy, as one list of what is new since it.

## Working on Arroxy

**architectural**:
Hard to undo once other code or stored data depends on it, such as changing the contract, the database schema or the engine interface, moving work between core, shell, clients and engines, or how processes start and stop; or a design that would rule out a feature the maintainer plans.

**deny proxy**:
The proxy deterministic tests run behind, which fails every request to the real network.
