// Profiles: every profile in its group, in the core's one order, the one this
// device's new downloads use starred, and the picked one's name, actions and
// choices. Which group each profile is in, and the groups' names and order,
// are the core's; which groups show closed is this window's (closedGroups.ts).
// Each change is an `edit` of the profile; Hide or Delete, Show again or
// Restore, Undo my edits and Duplicate are the actions the core put on its
// record. A user's own profile is deleted by the same `remove` that hides a
// built-in: either way it is kept out of sight, never erased (see docs/adr/0009-choices-in-layers-kept-in-the-core.md), so the
// downloads that follow it keep working and it can come back.
import { codeKey } from "@arroxy/client/text";
import { useMainFoot } from "@/components/main-foot";
import { useEffect, useId, useRef, useState } from "react";
import {
  ChevronRight,
  EyeOff,
  FolderPlus,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { reportNotices } from "@/view/report";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Hinted } from "@/components/hint";
import { Switch } from "@/components/ui/switch";
import { Page } from "@/components/page";
import { type Action, type Profile, type ProfileGroup, type WriteReport, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Draft } from "@/view/choices";
import { makeAllDefaults, makeRows, savedToast, takenIn } from "@/view/makeDefault";
import { useEdit } from "@/view/edit";
import { unsaved, unsavedIn, unsavedToast } from "@/view/refused";
import { useAct, useActionText } from "@/view/action";
import {
  activeProfileOf,
  arroxyName,
  builtInLine,
  byOrder,
  profileName,
  shownProfilesOf,
} from "@/view/profile";
import { type GroupShown, groupName, profilesByGroup, startingName } from "@/view/profileGroups";
import { ProfileEditor } from "./EditPane";
import { useClosedGroups } from "./closedGroups";
import { profileIcon } from "./ProfileSwitcher";
import { IconPicker } from "./IconPicker";
import { Label } from "@/components/ui/label";
import { ListGrid, ListSection, selectedRowOf, useListRow } from "@/components/list-grid";
import { ListPage } from "@/components/list-page";

// A header button's long words wrap inside it rather than run past a narrow page.
const wraps = "h-auto min-h-6 max-w-full min-w-0 shrink py-1 text-start whitespace-normal";

/** `at`: the profile to show first, such as the one a pencil edits; else the active one. */
export function ProfilesScreen({ at }: { at?: string | undefined }) {
  const s = useStore();
  // The list's foot, at the main area's foot, which toasts rise above.
  const listFoot = useMainFoot<HTMLElement>();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const ordered = [...s.profiles].sort(byOrder);
  // Deleted and hidden profiles show from the start: a profile a user can't find is worse than a longer list.
  const [hidden, setHidden] = useState(true);
  // The profile new downloads use.
  const using = activeProfileOf(s.profiles, s.prefs.activeProfile);
  const [picked, setPicked] = useState(at ?? using?.ref.key);
  // The removal waiting for a yes, while sites remember the profile.
  const [asking, setAsking] = useState<Action>();
  // In less room, whether the picked profile's page covers the list.
  const [opened, setOpened] = useState(at !== undefined);
  const pick = (key: string) => {
    setPicked(key);
    setOpened(true);
  };
  // None while the core sends no profile.
  const p: Profile | undefined =
    ordered.find((q) => q.ref.key === picked) ??
    using ??
    shownProfilesOf(s.profiles)[0] ??
    ordered[0];
  const shown = ordered.filter((q) => hidden || q.state === "active" || q === p);
  const [closed, toggle] = useClosedGroups();
  const groups = profilesByGroup(s.profileGroups, shown, { closed });
  // The rows the list shows: a closed group shows its header alone.
  const rows = groups.flatMap((g) => (g.open ? g.profiles : []));
  // The group whose name is typed in its header: one just made, or one renamed.
  const [naming, setNaming] = useState<string>();
  // An edit of a profile or a group, whose refusal, such as a group name
  // another group has, shows in a toast.
  const write = useEdit();
  // The profile this window makes, or a Duplicate makes, is picked and shown once the core names it.
  const pickMade = (r: WriteReport | undefined) => {
    const made = r?.results.find((q) => q.created)?.created as { key?: string } | undefined;
    if (made?.key) pick(made.key);
  };
  const create = (name: string, choices: Draft) =>
    void write([{ ref: { _tag: "profile" }, patch: { name, choices } } as never]).then(pickMade);
  // A profile moved: into a group, to a place in the one order, or both.
  const moveProfile = (
    q: Profile,
    to: { group?: string; place?: { before: string } | { after: string } },
  ) => write([{ ref: q.ref, patch: to, revision: q.revision } as never]);
  // A new group, named by the core and then typed in its header; its key.
  const newGroup = async () => {
    const r = await write([{ ref: { _tag: "profile_group" }, patch: {} } as never]);
    const made = r?.results.find((q) => q.created)?.created as { key?: string } | undefined;
    if (made?.key) setNaming(made.key);
    return made?.key;
  };
  // A drag in the list. Dropped on a row, the dragged profile takes its
  // place, in that row's group; on a group's header, it goes last in it.
  const [dragged, setDragged] = useState<string>();
  const drop = (on: Profile) => {
    const q = shown.find((r) => r.ref.key === dragged);
    setDragged(undefined);
    if (!q || q === on) return;
    const joins = q.group !== on.group;
    void moveProfile(q, {
      ...(joins ? { group: on.group } : {}),
      place:
        !joins && shown.indexOf(q) < shown.indexOf(on)
          ? { after: on.ref.key }
          : { before: on.ref.key },
    });
  };
  const dropIn = (g: GroupShown) => {
    const q = shown.find((r) => r.ref.key === dragged);
    setDragged(undefined);
    if (!q) return;
    const last = g.profiles.filter((r) => r !== q).at(-1);
    if (q.group === g.key && (!last || shown.indexOf(q) > shown.indexOf(last))) return;
    void moveProfile(q, {
      ...(q.group === g.key ? {} : { group: g.key }),
      ...(last ? { place: { after: last.ref.key } } : {}),
    });
  };
  // Ungroup reports its Undo, which the toast offers.
  const ungroup = (g: ProfileGroup, a: Action) =>
    void act(a).then((r) => {
      const next = r?.results.flatMap((q) => q.actions ?? []) ?? [];
      if (next.length)
        s.toast({
          key: "profiles.group.ungrouped",
          values: { name: groupName(x.t, g) },
          actions: next,
        });
    });
  // Remove and Restore read as the client words them for this profile (a
  // user's own is deleted and restored; a built-in hidden and shown again).
  const actText = (a: Action) =>
    x.t(`profiles.action.${a.code}`, {
      defaultValue: label(a),
    });
  const run = (a: Action) => void act(a).then(pickMade);
  // After Hide or Delete the menu's button may be gone: focus goes back to the list.
  const list = useRef<HTMLDivElement>(null);
  const moreAt = useRef<HTMLButtonElement>(null);
  const makeHintId = useId();
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current || document.activeElement !== document.body) return;
    refocus.current = false;
    selectedRowOf(list.current)?.focus();
  });
  const make = (
    <Button size="sm" onClick={() => create(x.t("profiles.newName"), {})}>
      <Plus aria-hidden />
      {x.t("profiles.new")}
    </Button>
  );
  if (p === undefined)
    return (
      <Page title={x.t("profiles.title")} actions={make}>
        <div className="p-4">
          <p className="text-sm text-muted-foreground">{x.t("profiles.none")}</p>
        </div>
      </Page>
    );
  // The sites that remember this profile, by the hosts a person knows them by.
  const sites = s.sites.filter((q) => q.spec.profile === p.ref.key);
  const sitesText = new Intl.ListFormat(x.lang).format(sites.map((q) => q.hosts[0] ?? q.ref.site));
  // Hide and Delete report what the core offers next, its Undo first, in a
  // toast, with what the removal moved: the devices and the sites that
  // used it. Removing one that sites remember asks first, naming them.
  const removeIt = (a: Action) => {
    // The removed profile stays shown, even when it was shown only for want of a pick.
    setPicked(p.ref.key);
    refocus.current = true;
    void act(a).then((r) => {
      const next = r?.results.flatMap((q) => q.actions ?? []) ?? [];
      if (next.length)
        s.toast({
          key: p.builtIn ? "profiles.hiddenToast" : "profiles.deletedToast",
          values: { name: profileName(x.t, p) },
          lines: reportNotices(r).map((n) => ({ ...n, kind: "notice" as const })),
          actions: next,
        });
    });
  };
  const askRemove = (a: Action) => (sites.length ? setAsking(a) : removeIt(a));
  const active = p === using;
  const restore = p.actions.find((a) => a.code === "restore_profile");
  // Make this your default is a button on each row of the profile's choices,
  // never a menu item: its actions are one per row, which a menu can't name.
  // Move up and Move down, the record's, step within the profile's group,
  // past its deleted and hidden profiles, and stop at the group's ends.
  const up = p.actions.find((a) => a.code === "move_up");
  const down = p.actions.find((a) => a.code === "move_down");
  const menu = p.actions.filter(
    (a) =>
      a !== restore &&
      a.code !== "remove" &&
      a.code !== "make_default" &&
      a.code !== "move_up" &&
      a.code !== "move_down",
  );
  const remove = p.actions.find((a) => a.code === "remove");
  const canUse = !restore && !active;
  const makeAll = makeAllDefaults(p.actions);
  const choiceNames = (keys: ReadonlyArray<string>) =>
    new Intl.ListFormat(x.lang).format(
      keys.map((k) => x.t(codeKey("value", `ChoiceKey.${k}`), { defaultValue: k })),
    );
  const makeHint =
    makeAll && x.t("choices.makeTheseDefaultsHint", { choices: choiceNames(makeRows(makeAll)) });
  // Each of the header's buttons goes once pressed, so focus moves to its menu.
  const useForNew = () => {
    s.setPrefs({ activeProfile: p.ref.key });
    moreAt.current?.focus();
  };
  const makeDefaults = (a: Action, button: HTMLElement) =>
    void act(a).then((r) => {
      // `act` has said why where it was refused.
      if (!r || unsavedIn(r)) return;
      const choices = choiceNames(takenIn(r));
      s.toast(savedToast(r, { key: "choices.madeTheseDefaults", values: { choices } }));
      // Never from where the person went meanwhile.
      if ([button, document.body].includes(document.activeElement as HTMLElement))
        moreAt.current?.focus();
    });

  return (
    <Page title={x.t("profiles.title")} actions={make}>
      <ListPage
        listWidth={15}
        onOpen={() => setOpened(true)}
        open={opened}
        onBack={() => setOpened(false)}
        back={x.t("pane.backTo", { screen: x.t("profiles.title") })}
        label={profileName(x.t, p)}
        list={(how) => (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
            <ListGrid
              kind="listbox"
              sections
              pick={how}
              elementRef={list}
              label={x.t("profiles.title")}
              rows={rows.map((q) => ({ key: q.ref.key, ids: [q.ref.key] }))}
              start={p.ref.key}
              onPick={pick}
              onOpen={pick}
            >
              {groups.map((g, i) => {
                const rec = g.group;
                const name = rec ? groupName(x.t, rec) : x.t("profiles.title");
                return (
                  <div key={g.key} className={cn("flex flex-col", i > 0 && "mt-2")}>
                    {/* A group the core hasn't sent yet shows its profiles with no header. */}
                    {rec ? (
                      <GroupHeader
                        g={rec}
                        count={g.profiles.length}
                        open={g.open}
                        onToggle={() => toggle(g.key)}
                        naming={naming === g.key}
                        onNaming={(on) => setNaming(on ? g.key : undefined)}
                        onRename={(name) =>
                          void write([
                            { ref: rec.ref, patch: { name }, revision: rec.revision } as never,
                          ])
                        }
                        onUngroup={(a) => ungroup(rec, a)}
                        canDrop={!!dragged}
                        onDrop={() => dropIn(g)}
                      />
                    ) : null}
                    {g.open && g.profiles.length > 0 ? (
                      <ListSection label={name}>
                        {g.profiles.map((q) => (
                          <ProfileRow
                            key={q.ref.key}
                            q={q}
                            shown={q === p}
                            active={q === using}
                            dragged={dragged === q.ref.key}
                            onDrag={setDragged}
                            onDrop={() => (dragged && q.state === "active" ? drop(q) : undefined)}
                            canDrop={!!dragged && q.state === "active"}
                            onPick={() => pick(q.ref.key)}
                          />
                        ))}
                      </ListSection>
                    ) : null}
                  </div>
                );
              })}
            </ListGrid>
            <footer ref={listFoot} className="mt-auto flex flex-col items-start gap-2 px-2 pt-3">
              <Button size="xs" variant="outline" onClick={() => void newGroup()}>
                <FolderPlus aria-hidden />
                {x.t("profiles.group.new")}
              </Button>
              <Label row className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch size="sm" checked={hidden} onCheckedChange={setHidden} />
                {x.t("profiles.showHidden")}
              </Label>
            </footer>
          </div>
        )}
      >
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-6">
          {/* Beside its list at every width, never centred away from it (DESIGN.md, Layout). */}
          <div className="flex max-w-3xl flex-col gap-5">
            <div className="flex items-start gap-3">
              <IconPicker key={p.ref.key} p={p} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <ProfileName key={p.ref.key} p={p} />
                {/* What it is, then whether new downloads use it. The overflow clip and
                    the items' negative start margin hide the dot of an item that
                    starts a line, which the dot would otherwise lead. */}
                <p className="overflow-hidden px-1.5 text-sm text-muted-foreground">
                  <span className="-ms-4 flex flex-wrap">
                    <span className="ps-4">
                      {p.builtIn ? builtInLine(x.t, p) : x.t("profiles.yours")}
                    </span>
                    {active && !restore ? (
                      <span className="relative inline-flex items-center gap-1 ps-4 before:absolute before:start-1.5 before:content-['·']">
                        <Star className="size-3.5 fill-current text-primary" aria-hidden />
                        {x.t("profiles.isActive")}
                      </span>
                    ) : null}
                  </span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1 pt-1.5">
                {restore ? (
                  <Button size="sm" variant="outline" onClick={() => run(restore)}>
                    {actText(restore)}
                  </Button>
                ) : null}
                {menu.length || remove || p.state === "active" ? (
                  <DropdownMenu key={p.ref.key}>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          ref={moreAt}
                          size="icon-sm"
                          variant="ghost"
                          aria-label={x.t("profiles.more")}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      {menu.map((a) => (
                        <DropdownMenuItem key={a.code} onClick={() => run(a)}>
                          {actText(a)}
                        </DropdownMenuItem>
                      ))}
                      {p.state === "active" ? (
                        <>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger>
                              {x.t("profiles.group.moveTo")}
                            </DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="min-w-44">
                              <DropdownMenuRadioGroup
                                value={p.group}
                                onValueChange={(v) => void moveProfile(p, { group: String(v) })}
                              >
                                {groups.flatMap((g) =>
                                  g.group === undefined
                                    ? []
                                    : [
                                        <DropdownMenuRadioItem key={g.key} value={g.key}>
                                          {groupName(x.t, g.group)}
                                        </DropdownMenuRadioItem>,
                                      ],
                                )}
                              </DropdownMenuRadioGroup>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() =>
                                  void newGroup().then((key) =>
                                    key === undefined ? undefined : moveProfile(p, { group: key }),
                                  )
                                }
                              >
                                <FolderPlus aria-hidden />
                                {x.t("profiles.group.newFor")}
                              </DropdownMenuItem>
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuItem
                            disabled={!up}
                            closeOnClick={false}
                            onClick={() => up && void act(up)}
                          >
                            {x.t("profiles.moveUp")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={!down}
                            closeOnClick={false}
                            onClick={() => down && void act(down)}
                          >
                            {x.t("profiles.moveDown")}
                          </DropdownMenuItem>
                        </>
                      ) : null}
                      {remove ? (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant={p.builtIn ? "default" : "destructive"}
                            onClick={() => askRemove(remove)}
                          >
                            {actText(remove)}
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            </div>
            {canUse || makeAll ? (
              <div className="-mt-2 flex flex-wrap gap-2">
                {canUse ? (
                  <Button size="xs" variant="outline" className={wraps} onClick={useForNew}>
                    <Star aria-hidden />
                    {x.t("profiles.makeActive")}
                  </Button>
                ) : null}
                {makeAll ? (
                  <Hinted
                    hint={makeHint ?? ""}
                    side="bottom"
                    render={
                      <Button
                        size="xs"
                        variant="outline"
                        className={wraps}
                        aria-describedby={makeHintId}
                        onClick={(e) => makeDefaults(makeAll, e.currentTarget)}
                      />
                    }
                  >
                    <Pin aria-hidden />
                    {x.t("choices.makeTheseDefaults", { count: makeRows(makeAll).length })}
                  </Hinted>
                ) : null}
                {makeAll ? (
                  <span id={makeHintId} hidden>
                    {makeHint}
                  </span>
                ) : null}
              </div>
            ) : null}
            {p.followers.devices.count > (active ? 1 : 0) ? (
              <p className="text-xs text-muted-foreground">
                {x.t("profiles.devices", { count: p.followers.devices.count })}
              </p>
            ) : null}
            {sites.length ? (
              <p className="text-xs text-muted-foreground">
                {x.t("profiles.sites", { count: sites.length, sites: sitesText })}
              </p>
            ) : null}
            {/* The page's padding, for the row that stays at its very top. */}
            <div className="contents [--page-pad:1.5rem]">
              <ProfileEditor key={p.ref.key} p={p} />
            </div>
            <p className="text-xs text-muted-foreground">{x.t("profiles.versions")}</p>
          </div>
        </div>
      </ListPage>
      <Dialog
        open={asking !== undefined}
        onOpenChange={(o) => (o ? undefined : setAsking(undefined))}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {x.t(
                p.builtIn ? "profiles.removeSitesTitleHide" : "profiles.removeSitesTitleDelete",
                { name: profileName(x.t, p) },
              )}
            </DialogTitle>
            <DialogDescription>
              {x.t("profiles.removeSites", {
                count: sites.length,
                sites: sitesText,
                name: profileName(x.t, p),
                yours:
                  using && using !== p ? profileName(x.t, using) : x.t("profiles.yourProfileNext"),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(undefined)}>
              {x.t("common.cancel")}
            </Button>
            <Button
              variant={p.builtIn ? "default" : "destructive"}
              onClick={() => {
                const a = asking;
                setAsking(undefined);
                if (a) removeIt(a);
              }}
            >
              {asking ? actText(asking) : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

/**
 * The profile's name as the page's heading, which a click (or Enter) turns
 * into a field: Enter or leaving it keeps the edit, Escape takes it back,
 * and focus returns to the heading. A renamed built-in shows ↺, which brings
 * back Arroxy's name for it.
 */
function ProfileName({ p }: { p: Profile }) {
  const s = useStore();
  const x = useText();
  const [editing, setEditing] = useState(false);
  const heading = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (!editing && back.current) {
      back.current = false;
      heading.current?.focus();
    }
  }, [editing]);
  // Whether a name may be cleared is the core's rule (a built-in's goes back
  // to Arroxy's name, the user's own always has one): its refusal shows.
  const rename = (name: string | null) =>
    unsaved(s.edit([{ ref: p.ref, patch: { name }, revision: p.revision } as never])).then(
      (why) => {
        if (why) s.toast(unsavedToast(why));
      },
    );
  const own = arroxyName(x.t, p);
  const shown = profileName(x.t, p);
  return (
    <div className="flex min-w-0 items-center gap-1">
      {/* The heading stays while its field is open, so the page's heading order holds. */}
      <h2 className={cn("min-w-0", editing && "max-w-md flex-1")}>
        {editing ? (
          // The field takes the heading's size and spot, holding the name as shown.
          <Input
            autoFocus
            className="h-9 px-1.5 text-lg font-semibold md:text-lg"
            aria-label={x.t("profiles.name")}
            defaultValue={shown}
            placeholder={own ?? shown}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.value = shown;
                e.stopPropagation();
              }
              if (e.key === "Enter" || e.key === "Escape") {
                // Else the key goes on to the heading that takes focus back, and reopens the field.
                e.preventDefault();
                back.current = true;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const name = e.target.value.trim();
              // An empty name, or a built-in's own, clears the user's name.
              if (name !== shown) void rename(name === "" || name === own ? null : name);
              setEditing(false);
            }}
          />
        ) : (
          <Button
            ref={heading}
            variant="ghost"
            size="block"
            data-names
            className="group/name h-9 max-w-full cursor-text rounded-md border border-transparent px-1.5 text-lg font-semibold"
            aria-describedby={`rename-${p.ref.key}`}
            onClick={() => setEditing(true)}
          >
            <bdi className="min-w-0 wrap-anywhere">{shown}</bdi>
            <Pencil
              className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100"
              aria-hidden
            />
            <span id={`rename-${p.ref.key}`} hidden>
              {x.t("profiles.rename")}
            </span>
          </Button>
        )}
      </h2>
      {own !== undefined && shown !== own && !editing ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={x.t("profiles.useArroxyName", { name: own })}
                // ↺ leaves with the name it undid: focus goes to the heading.
                onClick={() => void rename(null).then(() => heading.current?.focus())}
              />
            }
          >
            <RotateCcw aria-hidden />
          </TooltipTrigger>
          <TooltipContent>{x.t("profiles.useArroxyName", { name: own })}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/**
 * A profile in the list: shown beside it when picked, and dragged to another
 * place or group, a grip taking its icon's place under the pointer.
 */
function ProfileRow({
  q,
  shown,
  active,
  dragged,
  canDrop,
  onDrag,
  onDrop,
  onPick,
}: {
  q: Profile;
  shown: boolean;
  /** New downloads use it. */
  active: boolean;
  dragged: boolean;
  canDrop: boolean;
  onDrag: (key: string | undefined) => void;
  onDrop: () => void;
  onPick: () => void;
}) {
  const x = useText();
  const row = useListRow(q.ref.key, shown);
  const Icon = profileIcon(q);
  // The row's markers, which its own hint names, since a hint of their own
  // can't open inside the row the keyboard is on.
  const marks = [
    ...(q.modified ? [{ hint: x.t("profiles.modified") }] : []),
    ...(q.state === "removed"
      ? [
          {
            icon: q.builtIn ? EyeOff : Trash2,
            hint: x.t(q.builtIn ? "profiles.hidden" : "profiles.deleted"),
          },
        ]
      : []),
    ...(active ? [{ icon: Star, hint: x.t("profiles.active"), filled: true }] : []),
  ];
  return (
    <div
      role="presentation"
      draggable={q.state === "active"}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", profileName(x.t, q));
        onDrag(q.ref.key);
      }}
      onDragEnd={() => onDrag(undefined)}
      onDragOver={(e) => canDrop && e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        // Else the group's own drop takes it too.
        e.stopPropagation();
        onDrop();
      }}
      className={cn("group/row", dragged && "opacity-50")}
    >
      <Hinted
        hint={marks.map((m) => m.hint).join(" · ")}
        open={marks.length ? undefined : false}
        // Beside the row, not below it, where it would cover the next one.
        side="inline-end"
        render={
          <Button
            variant="ghost"
            {...row}
            onClick={onPick}
            className={cn(
              "h-9 w-full justify-start gap-2 rounded-md px-2 text-start font-normal",
              shown && "bg-muted text-primary hover:text-primary",
              q.state === "removed" && "text-muted-foreground",
            )}
          />
        }
      >
        {q.state === "active" ? (
          <GripVertical
            data-grip
            className="hidden size-4 shrink-0 cursor-grab text-muted-foreground group-hover/row:block group-has-focus-visible/row:block"
            aria-hidden
          />
        ) : null}
        <Icon
          className={cn(
            "size-4 shrink-0",
            !shown && "text-muted-foreground",
            q.state === "active" && "group-hover/row:hidden group-has-focus-visible/row:hidden",
          )}
          aria-hidden
        />
        <bdi className="min-w-0 flex-1 truncate">{profileName(x.t, q)}</bdi>
        {marks.map((m) => (
          <Marker key={m.hint} {...m} />
        ))}
      </Hinted>
    </div>
  );
}

/**
 * A compact state marker: an icon whose accessible name says what it means,
 * which the row's own hint shows. Without an icon, the blue dot a changed
 * choice row also shows.
 */
function Marker({
  icon: Icon,
  hint,
  filled,
}: {
  icon?: typeof Star;
  hint: string;
  filled?: boolean;
}) {
  return (
    <span role="img" aria-label={hint} className="flex shrink-0 items-center">
      {Icon ? (
        <Icon
          className={cn("size-3.5", filled ? "fill-current text-primary" : "text-muted-foreground")}
          aria-hidden
        />
      ) : (
        <span className="mx-1 size-1.5 rounded-full bg-primary" />
      )}
    </span>
  );
}

/**
 * A group's header in Profiles' list: its name and how many profiles it
 * holds, which open or close it, a double-click renaming it; and its menu:
 * Rename, Move group up and down, and Ungroup for a group of the user's own,
 * all but Rename the actions the core put on its record. The name's field
 * saves on Enter or on leaving it, and Escape takes the edit back; an empty
 * name, or a starting group's own, gives the group back the name Arroxy
 * ships. A profile dropped on the header goes last in the group.
 */
function GroupHeader({
  g,
  count,
  open,
  onToggle,
  naming,
  onNaming,
  onRename,
  onUngroup,
  canDrop,
  onDrop,
}: {
  g: ProfileGroup;
  count: number;
  open: boolean;
  onToggle: () => void;
  /** Whether its name is being typed. */
  naming: boolean;
  onNaming: (on: boolean) => void;
  /** A new name; null gives back the name Arroxy ships. */
  onRename: (name: string | null) => void;
  onUngroup: (a: Action) => void;
  canDrop: boolean;
  onDrop: () => void;
}) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const [over, setOver] = useState(false);
  const toggleEl = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (!naming && back.current) {
      back.current = false;
      toggleEl.current?.focus();
    }
  }, [naming]);
  const name = groupName(x.t, g);
  const own = startingName(x.t, g);
  const up = g.actions.find((a) => a.code === "move_up");
  const down = g.actions.find((a) => a.code === "move_down");
  const remove = g.actions.find((a) => a.code === "remove");
  return (
    <div
      role="presentation"
      onDragOver={(e) => {
        if (!canDrop) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop();
      }}
      className={cn(
        "group/head flex h-7 items-center gap-0.5 rounded-md",
        over && "bg-primary/10 ring-1 ring-primary/40",
      )}
    >
      {naming ? (
        <Input
          autoFocus
          aria-label={x.t("profiles.group.name")}
          className="h-7 flex-1 px-1.5 text-xs md:text-xs"
          defaultValue={name}
          placeholder={own ?? name}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.currentTarget.value = name;
              e.stopPropagation();
            }
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              back.current = true;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const typed = e.target.value.trim();
            if (typed !== name) onRename(typed === "" || typed === own ? null : typed);
            onNaming(false);
          }}
        />
      ) : (
        <Button
          ref={toggleEl}
          variant="ghost"
          size="xs"
          aria-expanded={open}
          onClick={onToggle}
          onDoubleClick={() => onNaming(true)}
          // A disclosure, not a menu's trigger: open, it keeps the header's plain look.
          className="min-w-0 flex-1 justify-start gap-1 px-1 text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-muted aria-expanded:hover:text-foreground"
        >
          <ChevronRight
            className={cn("transition-transform", open ? "rotate-90" : "rtl:-scale-x-100")}
            aria-hidden
          />
          <bdi className="min-w-0 truncate">{name}</bdi>
          <span className="font-normal">{count}</span>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              className="text-muted-foreground opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
              aria-label={x.t("profiles.group.more", { name })}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => onNaming(true)}>
            {x.t("profiles.group.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!up} closeOnClick={false} onClick={() => up && void act(up)}>
            {x.t("profiles.group.moveUp")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!down}
            closeOnClick={false}
            onClick={() => down && void act(down)}
          >
            {x.t("profiles.group.moveDown")}
          </DropdownMenuItem>
          {remove ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onUngroup(remove)}>{label(remove)}</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
