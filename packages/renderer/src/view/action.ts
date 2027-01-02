// Actions as every screen runs them: one label, and one way to carry each
// out, whatever the action is.
import type { Feature } from "@arroxy/contract/features";
import {
  type Action,
  type FileOwner,
  type Fill,
  type Task,
  type WriteReport,
  useRefSets,
  useStore,
  useStoreNow,
} from "@/store";
import { fixAfterText } from "@arroxy/client/text";
import { oncePressed } from "@/live/onePress";
import { useText } from "@/i18n";
import { unmarked } from "@/lib/direction";
import { useActionPane, useFeedbackPane, useGo, useImportPane, useNotesPane } from "./nav";
import { useOpenText } from "./openText";
import { usePick } from "./pick";
import { sendAsked, startedToast } from "@/screens/transcripts/make/askFirst";
import { inDownloadsToast } from "./again";
import { remakeToast } from "./remake";
import {
  notFoundToast,
  otherFileToast,
  routeThroughToast,
  signInStaysToast,
  skipsOf,
  type Unsaved,
  unsavedBesideSize,
  unsavedBy,
  unsavedIn,
  unsavedToast,
} from "./refused";
import { leftBy, retriedBy } from "./retried";
import { filesGone, questionOf, waitOf } from "./task";
import { openPicks, slotValue, standingFills, type Suggestion } from "./slots";
import { folderName } from "./value";

/**
 * A name the core suggests, in the window's words.  Without the marks an
 * Arabic sentence carries (`unmarked`): it is saved as the profile's or
 * group's own name, which every client and language then shows and finds.
 */
export function useSuggestionText() {
  const x = useText();
  return (g: Suggestion) => unmarked(x.code("suggestion", g));
}

/**
 * An action's key among those it is listed with: its code, and its
 * parameters too, since a code may be offered once per thing it acts on,
 * as Don't make is once per extra.
 */
export const actionKey = (a: Action) =>
  a.params === undefined ? a.code : `${a.code}:${JSON.stringify(a.params)}`;

/** An action's label: its code's catalog entry with the core's parameters, and its reach on a set. */
export function useActionText() {
  const x = useText();
  return (a: Action) => {
    // The window shows the path itself, so the label says only what happens.
    const text =
      a.code === "show_folder"
        ? x.t("action.reveal")
        : a.code === "open_file"
          ? x.t("action.openFile")
          : // The window is where it leads, so the label names the screen.
            a.code === "sign_in_in_window"
            ? x.t("action.signInOnSites")
            : x.action(a);
    // One that asks the person first says so.
    return a.confirm ? x.t("common.asksFirst", { label: text }) : text;
  };
}

/**
 * A whole list's actions from its downloads' `set`: its Pause, Resume,
 * Start now and Cancel say no number, as those of the list's own task, which
 * stand in their place until its look-up ends.
 */
export const ofList = (set: ReadonlyArray<Action>): ReadonlyArray<Action> =>
  set.map((a) => {
    if (a.confirm || !["pause", "resume", "start_now", "cancel"].includes(a.code)) return a;
    const { reach: _, ...plain } = a;
    return plain;
  });

/**
 * The actions on all that is still to come of the list `id`, once read,
 * followed by the list, so a download that ends leaves them as they are;
 * none without one. Its Limit speed… and Change folder… are the list's own task's,
 * whose limit and folder what it adds later follows too.
 */
export function useListActions(id: string | undefined): ReadonlyArray<Action> {
  const [set] = useRefSets(
    id === undefined
      ? []
      : [{ _tag: "task", where: { origin: [id], state: ["queued", "active"] } }],
    "actions",
  );
  return ofList(set?.actions ?? []).map((a) => {
    if (id === undefined || !asksValue(a)) return a;
    const { reach: _, ...plain } = a;
    const patch = (a.call as { readonly batch?: ReadonlyArray<{ readonly patch?: unknown }> })
      .batch?.[0]?.patch;
    return {
      ...plain,
      call: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch }] },
    } as Action;
  });
}

/** The action that changes the start time `t` waits for, while it does. */
export const startTimeAction = (t: Task): Action | undefined => {
  const w = waitOf(t);
  return w?._tag === "held"
    ? w.hold.actions.find((a) => a.code === "change_start_time")
    : undefined;
};

/** Whether `a` asks for its value before it is sent, beside the list it was pressed in. */
export const opensPane = (a: Action) =>
  a.code === "limit_speed" || (a.code === "get_subtitles" && a.reach !== undefined);

/**
 * Whether `a` asks for its value first, there or in the system's folder picker: it stands in a
 * menu, never as a button of its own, and leaves its selection until the value is sent.
 */
export const asksValue = (a: Action) => opensPane(a) || a.code === "change_folder";

/** The id of the one record `a` acts on; undefined for an action on a set, of one too. */
export const oneOf = (a: Action): string | undefined =>
  a.reach !== undefined
    ? undefined
    : (a.call as { batch?: ReadonlyArray<{ ref?: { id?: string } }> } | undefined)?.batch?.[0]?.ref
        ?.id;

/**
 * Shows a file or folder in the file manager, or says why the window can't:
 * a window in a browser has no shell, a path that moved isn't there, and a
 * network path is never looked up.
 */
export function useReveal() {
  const now = useStoreNow();
  return async (path: string) => {
    const s = now();
    if (!s.reveal) return s.toast({ key: "action.revealHere" });
    const shown = await s.reveal(path);
    if (shown === "missing") s.toast({ key: "action.notThere", values: { path } });
    else if (shown !== "shown") s.toast({ key: "action.cantShow", values: { path } });
  };
}

/**
 * A finished download's file opened (`file`) or shown in its folder
 * (`folder`), as its row's double-click and Cmd/Ctrl+double-click and the
 * list's keys do: by the download's own Open or Show in folder, which the
 * core offers for its main file; one it offers no Open for, as an app, is shown
 * in its folder by either. Where the core finds the files away, it says
 * so instead: a drive not connected, or else that the file isn't there
 * anymore. `offers` says whether either applies, so a download not finished
 * yet leaves the gesture to whatever else takes it.
 */
export function useOpenFile() {
  const now = useStoreNow();
  const act = useAct();
  const what = (t: Task, where: "file" | "folder") => {
    const by = (code: string) => t.actions.find((a) => a.code === code);
    const a = (where === "file" ? by("open_file") : undefined) ?? by("show_folder");
    const away = filesGone(t);
    const path = t.outputs.find((o) => o.required && o.state === "delivered")?.files[0];
    return a ?? (away !== undefined && path !== undefined ? { away, path } : undefined);
  };
  return {
    offers: (t: Task, where: "file" | "folder") => what(t, where) !== undefined,
    open: (t: Task, where: "file" | "folder") => {
      const w = what(t, where);
      if (w === undefined) return;
      const s = now();
      if (!("away" in w)) return void act(w);
      if (w.away === "offline") s.toast({ key: "done.result.offline" });
      else s.toast({ key: "action.notThere", values: { path: w.path } });
    },
  };
}

// The actions a person does at the site, which carry no call: the desktop
// app opens Explore at the page the action names.
const atSite = new Set(["sign_in", "sign_in_other_account", "get_access", "confirm_at_site"]);

/**
 * What a write's report comes to: `made`; `offered` where it would download
 * again a video in Downloads, whose toast names that copy with the core's
 * Download again (`inDownloadsToast`); else why it wasn't made, for the
 * caller to say where the person is looking.  One a finished file doesn't
 * have yet is `made`, and a toast offers to make the file again (`remakeToast`).
 */
export function useTellReport() {
  const s = useStore();
  const go = useGo();
  return (r: WriteReport): "made" | "offered" | Unsaved => {
    const copy = inDownloadsToast(r, (task) => go("queue", { task }));
    if (copy) s.toast(copy);
    if (copy?.actions?.length) return "offered";
    const no = unsavedIn(r);
    if (no !== undefined) return no;
    const remake = remakeToast(r);
    if (remake) s.toast(remake);
    return "made";
  };
}

/**
 * Carries an action out: a sign-in in Explore, a folder in the file
 * manager, a page in the system browser, an install in a terminal the
 * desktop app opens or a command copied to run in one, the downloaded
 * update in the desktop app, any other by sending the call the core
 * composed, with each name it suggests as the window words it, `fills`
 * at the slots the person filled, such as the yes to a size, and the
 * folder or file the person picks (`usePick`) at another such slot. Settles
 * once the core has answered, with the call's write report, such as the
 * profile a Duplicate made; undefined for a call that fails. A toast says
 * why a call failed, and why the core refused a write, whose report is
 * still returned; `tell` takes that telling over for a call that goes
 * through `said`, for a caller that sends many and says them together,
 * except one that would download again a video in Downloads, whose own
 * toast names that copy (`inDownloadsToast`), and Find it's that left a
 * file not found, whose own offers the ways on (`notFoundToast`). A file
 * the person pointed at that isn't as Arroxy made it is said too (`otherFileToast`). A
 * write that retried more than one task says how many (`retriedBy`) in a
 * toast, and one that changed the folder of some says how many and where to. New link… without a link opens the details at its field; Choose sites opens Sites, Sign in on Sites the site's row there, Send feedback the form in the
 * side pane, Report this the same form about its download, and Star on GitHub its page before its call.
 * `latest`: the action as the core offers it once the person has picked its folder or file.
 * `task`: the download whose actions these are, which Explore offers to try
 * again once the person has got access at its site.
 */
export function useAct(task?: string) {
  const now = useStoreNow();
  const go = useGo();
  const feedback = useFeedbackPane();
  const importPane = useImportPane();
  const notesPane = useNotesPane();
  const actionPane = useActionPane();
  const word = useSuggestionText();
  const reveal = useReveal();
  const openText = useOpenText();
  const pick = usePick();
  const label = useActionText();
  const x = useText();
  // A call that didn't go through: the toast says why, so none is
  // dropped without a word, whether the core refused the call or its
  // report says it refused the write, as it does a button the record
  // changed under. A size the person is asked to confirm is no refusal
  // to tell: its caller asks.
  // `tell` says why, a toast by default; a caller that sends many together
  // gathers them (`unsavedToasts`). `reports` false where the caller words
  // a refused report itself, as Open does.
  const said = async (
    sent: Promise<WriteReport | undefined>,
    tell: (u: Unsaved) => void = (u) => now().toast(unsavedToast(u)),
    reports = true,
  ) => {
    const s = now();
    try {
      const r = await sent;
      // One that would download again a video in Downloads names that copy and offers the core's Download again.
      const copy = reports ? inDownloadsToast(r, (task) => go("queue", { task })) : undefined;
      const told = copy ?? (reports ? (notFoundToast(r) ?? otherFileToast(r)) : undefined);
      if (told) {
        s.toast(told);
        return r;
      }
      // A size the core asks about is the caller's to ask; any other refusal beside it is told now.
      const no = reports ? unsavedBesideSize(r) : undefined;
      if (no) tell(no);
      return r;
    } catch (e) {
      tell(unsavedBy(e));
      return undefined;
    }
  };
  // A write that retried more than one task says how many, as nothing
  // else on screen does until each row moves, and a Remove that left some in
  // the list how many, one that changed the route for every site which
  // proxy it goes through, and a Remove that couldn't sign an account out
  // that it stays signed in; a refused one's toast says why instead.
  const counted = (a: Action, r: WriteReport | undefined, picked?: string) => {
    if (r === undefined || unsavedIn(r)) return r;
    const s = now();
    if (a.code === "change_folder" && picked !== undefined) {
      const folder = folderName(x, picked);
      const one = oneOf(a);
      // Those that go there by now, one that did already too: all but those skipped whole,
      // not at a part of the write, as what a list has begun is.
      const count = r.results
        .flatMap((k) => k.skipped.filter((s) => s.path === undefined))
        .reduce((n, k) => n - (k.count ?? 1), a.reach?.count ?? 1);
      // A list's own write counts itself alone, whatever it has and will add; its task may
      // have ended, so not every one is among those read here.
      const t = s.taskHeld((k) => k.ref.id === one);
      if (one !== undefined && (t === undefined ? !s.downloadsComing : t.downloads !== undefined))
        s.toast({ key: "toast.listFolderChanged", values: { folder } });
      else if (count > 0) s.toast({ key: "toast.folderChanged", values: { count, folder } });
    }
    const n = retriedBy(a, r);
    if (n > 1) s.toast({ key: "toast.retrying", values: { count: n } });
    const left = leftBy(a, r);
    if (left > 0) s.toast({ key: "toast.stayed", values: { count: left } });
    const started = startedToast(a, r, () => go("transcripts"));
    // Once, where one press sends several writes, as for things and lists picked together.
    if (started && !s.toasts.some((t) => t.key === started.key)) s.toast(started);
    const through = routeThroughToast(r);
    if (through) s.toast(through);
    const stays = signInStaysToast(r);
    if (stays) s.toast(stays);
    return r;
  };
  return async (
    a: Action,
    fills: ReadonlyArray<Fill> = [],
    on?: "hold" | "failure",
    tell?: (u: Unsaved) => void,
    latest?: () => Action | undefined,
  ): Promise<WriteReport | undefined> => {
    const s = now();
    // The feedback form is the window's own, with no call.
    if (a.code === "send_feedback") return void feedback.show();
    if (a.code === "report_download") {
      const about = (a.params as { readonly about?: unknown } | undefined)?.about;
      return void feedback.show(typeof about === "string" ? about : undefined);
    }
    // The import's question, which the side pane shows with what to tick.
    if (a.code === "preview_import") return void importPane.show();
    // A file's text, with its video beside it: the page plays it, once it is there.
    const file = (a.call as { readonly batch?: ReadonlyArray<{ readonly ref?: FileOwner }> })
      ?.batch?.[0]?.ref;
    if (a.code === "play_file" && file !== undefined) return void (await openText(file));
    // A folder only the person's own computer can show, so it has no call.
    const path = (a.params as { readonly path?: unknown } | undefined)?.path;
    if (a.code === "show_folder" && typeof path === "string") return void (await reveal(path));
    // The tip's feature, on the page of what Arroxy can do; the call then ends the tip.
    const feature = (a.params as { readonly tip?: Feature } | undefined)?.tip;
    if (a.code === "show_tip" && feature !== undefined) go("canDo", { feature });
    // What's new, which the side pane lists, with the running version's page at its top.
    if (a.code === "release_notes") return void notesPane.show();
    // A page: in the system browser.
    const page = (a.params as { readonly page?: unknown } | undefined)?.page;
    // The star is given on its page, which opens first; the call then ends the asks.
    if (a.code === "star_on_github" && typeof page === "string" && /^https:\/\//i.test(page))
      window.open(page, "_blank", "noopener,noreferrer");
    // A command the person runs in a terminal on the core's computer:
    // the desktop app opens one that runs it, else the window copies it.
    const command = (a.params as { readonly command?: unknown } | undefined)?.command;
    const tool = (a.params as { readonly tool?: unknown } | undefined)?.tool;
    if (a.code === "install_tool" && typeof command === "string") {
      // Where the shell opens no terminal, or refuses as its own read of
      // the queue lags this window's, the person still gets the command.
      if (s.installTool && typeof tool === "string") {
        const install = s.installTool;
        // Pressed twice, it opens one terminal, and says so once.
        const opened = await oncePressed(
          `install ${tool}`,
          async () => {
            const started = await install(tool).catch(() => false);
            if (started) s.toast({ key: "action.installing", values: { tool: x.name.tool(tool) } });
            return started;
          },
          (started) => started,
        );
        if (opened) return;
      }
      const copied = await navigator.clipboard?.writeText(command).then(
        () => true,
        () => false,
      );
      return void s.toast({
        key: copied ? "action.commandCopied" : "action.runCommand",
        values: { command },
      });
    }
    if (atSite.has(a.code)) {
      // Only an Explore fix names a page: another source's is done where
      // it comes from, so the window words it, and what follows, and opens
      // nothing.
      const named = (a.params as { readonly page?: unknown } | undefined)?.page;
      if (named === undefined) {
        const after = fixAfterText(x.t, a, on);
        return void s.toast({
          key: "action.atSource",
          values: { action: after === undefined ? x.action(a) : `${x.action(a)}. ${after}` },
        });
      }
      if (!s.explore) return void s.toast({ key: "signIns.desktopOnly" });
      // The page the core names for it, on its site.
      const { page, site, clear } = (a.params ?? {}) as {
        page?: unknown;
        site?: unknown;
        clear?: unknown;
      };
      if (typeof page !== "string" || !/^https?:\/\//i.test(page) || typeof site !== "string")
        return void s.toast({ key: "action.cantHere", values: { action: x.action(a) } });
      // Hosts whose cookies Explore removes first, to sign in as another account.
      const hosts = Array.isArray(clear)
        ? clear.filter((h): h is string => typeof h === "string")
        : [];
      void s.explore.do({
        _tag: "signIn",
        page,
        site,
        ...(hosts.length === 0 ? {} : { clear: hosts }),
        ...(a.code === "get_access"
          ? { action: "get_access" }
          : a.code === "confirm_at_site"
            ? { action: "confirm_at_site" }
            : {}),
        ...(task === undefined ? {} : { task }),
      });
      return void go("explore");
    }
    // The setting the notice names: where the encoders' numbers are kept,
    // or the route a download that got no answer may need a proxy on.
    const setting = (a.params as { setting?: unknown } | undefined)?.setting;
    if (a.code === "show_setting" && (setting === "encoders" || setting === "route"))
      return void go("settings", { settings: setting });
    // The user's own key for a site, where it is set beside the tools' own files.
    if (a.code === "use_own_key")
      return void go("settings", {
        settings: `site_key.${String((a.params as { site?: unknown } | undefined)?.site)}`,
      });
    // Where each site's sign-in mode is set, such as to the browser whose
    // sign-ins came over from old Arroxy.
    if (a.code === "choose_sites") return void go("signIns", { search: true });
    // A download that waits for a new link takes it in its details, unless this carries it.
    const waits = (a.call as { readonly batch?: ReadonlyArray<{ readonly ref?: { id?: string } }> })
      ?.batch?.[0]?.ref?.id;
    if (a.code === "new_link" && fills.length === 0 && waits !== undefined)
      return void go("queue", { task: waits, newLink: true });
    // A site's sign-in, at its row in Sites.
    const site = (a.params as { site?: unknown } | undefined)?.site;
    if (a.code === "sign_in_in_window" && typeof site === "string")
      return void go("signIns", { site });
    // The downloaded update, which only the desktop app installs, on the
    // core's own computer (see docs/adr/0011-every-request-on-the-users-route.md).
    if (a.code === "restart_to_update" || a.code === "restart_to_install") {
      const [there, not] =
        a.code === "restart_to_update"
          ? (["action.restartHere", "action.notUpdated"] as const)
          : (["action.installHere", "action.notInstalled"] as const);
      if (!s.shell) return void s.toast({ key: there });
      return void (await s.shell
        .restartToUpdate()
        .catch((e: unknown) => s.toast({ key: not, values: { reason: x.failure(e) } })));
    }
    // A speed limit: one download's, or a list's, is a row of its details; several's, the side
    // pane asks for and sends back here filled, as it does for one whose details ask a question.
    if (opensPane(a) && fills.length === 0) {
      const one = oneOf(a);
      const asks = s.taskHeld((t) => t.ref.id === one && questionOf(t) !== undefined) !== undefined;
      if (one === undefined || asks || a.code !== "limit_speed")
        return void actionPane.show({ action: a });
      return void go("queue", { task: one, row: "speedLimit" });
    }
    // An add's start time is a row of each download that waits for it.
    if (a.code === "change_start_time" && fills.length === 0) {
      const key = (a.call as { batch?: ReadonlyArray<{ ref?: { key?: string } }> } | undefined)
        ?.batch?.[0]?.ref?.key;
      const one = s.taskHeld((t) => t.add === key && startTimeAction(t) !== undefined);
      if (one !== undefined) return void go("queue", { task: one.ref.id, row: "startTime" });
    }
    // One only a person can do that this window doesn't know how to carry out.
    if (a.call === undefined)
      return void s.toast({ key: "action.cantHere", values: { action: x.action(a) } });
    const standing = [...standingFills(a, word), ...fills];
    // Open is the core's: on this computer it starts the file's app, and
    // anywhere else, or when the file can't be opened, its reason shows.
    // Open with… says nothing more: its window is on this screen.
    if (a.code === "open_file" || a.code === "open_with") {
      const r = await said(s.send(a, standing), undefined, false);
      const why = skipsOf((r?.results ?? []).flatMap((k) => k.skipped));
      // The core's one reason already says Not opened, so it is the heading.
      if (why.length === 1) s.toast({ key: "toast.notOpened", heading: why[0]! });
      else if (why.length > 1) s.toast({ key: "toast.notOpened", lines: why });
      return r;
    }
    // A folder or a file on the core's computer the person picks, such as
    // another folder for a download or a cookies.txt file, starting
    // at what the call holds there. A cancel sends nothing; a typed path
    // the core refuses its dialog says why, a picked one a toast. Several records
    // that each take a folder get the one that is picked.
    const open = openPicks(a, fills);
    const slot = open[0];
    if (slot === undefined) return counted(a, await said(sendAsked(s, a, standing), tell));
    if (
      open.length > 1 &&
      open.some(
        (o) => o.need !== "folder" || o.at.slice(2).join("/") !== slot.at.slice(2).join("/"),
      )
    )
      return void s.toast({ key: "action.cantHere", values: { action: x.action(a) } });
    const held = slotValue(a, slot);
    let missed: ReturnType<typeof notFoundToast>;
    let picked: string | undefined;
    // While the person picks, a set's reach may be let go, and its downloads change.
    let sent = a;
    const used = await pick(slot.need, label(a), {
      ...(typeof held === "string" && held !== "" ? { at: held } : {}),
      use: async (path) => {
        picked = path;
        sent = latest?.() ?? a;
        const r = await s.send(sent, [
          ...standing,
          ...open.map((o) => ({ at: o.at, value: path })),
        ]);
        const no = unsavedIn(r);
        missed = notFoundToast(r);
        return no ? { unsaved: no } : { done: r };
      },
    });
    if (used === undefined) return;
    if ("unsaved" in used) return void s.toast(missed ?? unsavedToast(used.unsaved));
    if (missed) s.toast(missed);
    return counted(sent, used.done, picked);
  };
}
