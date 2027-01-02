// What a person sorts torrents by: categories, which may have a folder and a way
// of sharing, and tags, which are words on a torrent and nothing else.
import { type ReactNode, useId, useState } from "react";
import { Folder, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { rowOf } from "@/components/list-grid";
import { useText } from "@/i18n";
import { useSame } from "@/lib/same";
import {
  type Action,
  type EditItem,
  type Torrent,
  type TorrentCategory,
  useStoreNow,
  useTorrentCategories,
  useTorrentCount,
  useTorrents,
} from "@/store";
import { type Unsaved, unsaved, unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";
import { SaidLines } from "@/view/said";
import { inOrder, itsTag, NONE, tagsOf } from "@/view/torrentFilters";
import { offeredOn, SHARE_BACK, type Sharing } from "@/view/torrents";
import { type Change, useEndsAsk } from "./ends";
import { useTorrentSetting } from "./FirstVisit";
import {
  backOf,
  FolderBox,
  kindOfSharing,
  kindsOfSharing,
  OneOf,
  ruleOfKind,
  USUAL,
} from "./parts";

type To = { readonly id: string; readonly name: string; readonly folder?: string | undefined };
type Asked =
  | {
      readonly of: "category";
      readonly category?: TorrentCategory;
      readonly ts: ReadonlyArray<Torrent>;
    }
  | { readonly of: "tag"; readonly ts: ReadonlyArray<Torrent> }
  | { readonly of: "name"; readonly t: Torrent };

/** A category as torrents are put in it. */
export const toOf = (c: TorrentCategory): To => ({
  id: c.ref.id,
  name: c.message,
  folder: c.spec.folder,
});

/** What is done to categories and tags, and the `dialog` a screen renders for what that asks. */
export function useSorting() {
  const x = useText();
  const now = useStoreNow();
  const moves = useTorrentSetting<boolean>("category_moves").value === true;
  const ends = useEndsAsk();
  const [asked, setAsked] = useState<Asked>();
  const write = async (changes: ReadonlyArray<Change>): Promise<boolean> => {
    if (changes.length === 0) return false;
    const no = await unsaved(now().edit(changes as unknown as ReadonlyArray<EditItem>));
    if (no) now().toast(unsavedToast(no));
    return no === undefined;
  };
  const tagAll = (
    ts: ReadonlyArray<Torrent>,
    key: "addTags" | "removeTags",
    tagOf: (t: Torrent) => string,
  ) => write(ts.map((t) => ({ ref: t.ref, patch: { [key]: [tagOf(t)] } })));
  const categorise = async (ts: ReadonlyArray<Torrent>, to: To | undefined) => {
    const those = ts.filter((t) => t.category?.id !== to?.id);
    const changes = those.map((t) => ({ ref: t.ref, patch: { category: to?.id ?? null } }));
    if (changes.length === 0 || !(await ends.inTurn(changes, () => write(changes)))) return;
    now().toast({
      key: to ? "torrents.sort.into" : "torrents.sort.out",
      values: { count: those.length, ...(to && { name: to.name }) },
      undo: () =>
        void write(
          those.map((t) => ({
            ref: t.ref,
            patch: {
              category: t.category?.id ?? null,
              // A rule left to it by a category that was removed went with the change.
              ...(t.spec.sharing === undefined ? {} : { sharing: t.spec.sharing }),
              // Back in its category it would go to that one's folder, wherever it was.
              ...(moves ? { folder: t.movingTo ?? t.folder } : {}),
            },
          })),
        ),
    });
  };
  const acts = useSame({
    categorise,
    /** Puts `tag` on those that don't have it, or takes it off. */
    tag: async (ts: ReadonlyArray<Torrent>, tag: string, on: boolean) => {
      const those = ts.filter((t) => (itsTag(t, tag) !== undefined) !== on);
      await tagAll(those, on ? "addTags" : "removeTags", () => tag);
    },
    /** Takes `tag` off all that have it, after which there is none. */
    dropTag: async (ts: ReadonlyArray<Torrent>, tag: string) => {
      const those = ts.filter((t) => itsTag(t, tag) !== undefined);
      if (await tagAll(those, "removeTags", () => tag))
        now().toast({
          key: "torrents.sort.tagGone",
          values: { name: tag },
          undo: () => void tagAll(those, "addTags", (t) => itsTag(t, tag) ?? tag),
        });
    },
    removeCategory: async (c: TorrentCategory) => {
      const remove = (c.actions as ReadonlyArray<Action>).find((a) => a.code === "remove_category");
      if (remove === undefined) return;
      const no = await now().send(remove).then(unsavedIn, unsavedBy);
      if (no) return now().toast(unsavedToast(no));
      now().toast({
        key: "torrents.sort.gone",
        values: { name: c.message },
        undo: () => void write([{ ref: c.ref, patch: { restore: true } }]),
      });
    },
    /** `ts`: those that go into the one made. */
    newCategory: (ts: ReadonlyArray<Torrent>) => setAsked({ of: "category", ts }),
    editCategory: (category: TorrentCategory) => setAsked({ of: "category", category, ts: [] }),
    newTag: (ts: ReadonlyArray<Torrent>) => setAsked({ of: "tag", ts }),
    rename: (t: Torrent) => setAsked({ of: "name", t }),
  });
  const close = () => setAsked(undefined);
  return {
    acts,
    dialog: (
      <>
        {ends.dialog}
        {asked?.of === "category" ? (
          <CategoryAsk
            category={asked.category}
            onMade={(to) => void categorise(asked.ts, to)}
            onClose={close}
          />
        ) : asked?.of === "name" ? (
          <RenameAsk t={asked.t} onClose={close} />
        ) : asked ? (
          <Ask
            title={x.t("torrents.sort.newTag")}
            about={x.t("torrents.sort.newTagAbout")}
            name=""
            go={x.t("torrents.sort.addTag")}
            save={(name) =>
              unsaved(
                now().edit(
                  asked.ts.map((t) => ({
                    ref: t.ref,
                    patch: { addTags: [name] },
                  })) as unknown as ReadonlyArray<EditItem>,
                ),
              )
            }
            onClose={close}
          />
        ) : null}
      </>
    ),
  };
}
export type Sorting = ReturnType<typeof useSorting>["acts"];

/** A question with a name to type, and what else `children` ask. */
function Ask({
  title,
  about,
  name: was,
  example,
  empty = false,
  back,
  go,
  save,
  onClose,
  children,
}: {
  title: string;
  about: string;
  name: string;
  example?: string;
  /** No name is an answer, too. */
  empty?: boolean;
  /** What gets the focus after it, where that isn't what had it before. */
  back?: () => HTMLElement | true;
  go: string;
  /** Answers why it can't be, where it can't, or "stay" where the person took it back. */
  save: (name: string) => Promise<Unsaved | "stay" | undefined>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const x = useText();
  const id = useId();
  const [name, setName] = useState(was);
  const [why, setWhy] = useState<Unsaved>();
  const [going, setGoing] = useState(false);
  const typed = name.trim();
  const can = (empty || typed !== "") && !going;
  return (
    <Dialog open disablePointerDismissal={name !== was} onOpenChange={(o) => !o && onClose()}>
      <DialogContent {...(back ? { finalFocus: back } : {})}>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            // One in a dialog over this one is in its tree, too.
            e.stopPropagation();
            if (!can) return;
            setGoing(true);
            void save(typed).then((no) => {
              setGoing(false);
              if (no === undefined) onClose();
              else setWhy(no === "stay" ? undefined : no);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{about}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={id}>{x.t("torrents.sort.name")}</Label>
              <Input
                id={id}
                autoFocus
                value={name}
                placeholder={example}
                aria-invalid={why !== undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setWhy(undefined);
                }}
              />
            </div>
            {children}
          </div>
          {why ? (
            <div role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
              {"lines" in why ? <SaidLines lines={why.lines} /> : why.reason}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {x.t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!can}>
              {go}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameAsk({ t, onClose }: { t: Torrent; onClose: () => void }) {
  const x = useText();
  const now = useStoreNow();
  const [files, setFiles] = useState(false);
  // Before its files are known nothing of it lies anywhere, and on its way it keeps its name.
  const canFiles = t.fileCount !== undefined && t.movingTo === undefined && t.state !== "choosing";
  return (
    <Ask
      title={x.t("torrents.rename.title")}
      about={x.t("torrents.rename.about")}
      name={t.message}
      // Emptied, it has its own name again.
      example={t.ownName ?? t.message}
      empty
      back={() => rowOf(document.body, t.ref.id) ?? true}
      go={x.t("torrents.rename.go")}
      save={async (typed) => {
        const { message, ownName, ref } = t;
        // Its own name, or none, is no name of the person's.
        const name = typed === "" || typed === (ownName ?? message) ? null : typed;
        const isSame = typed === message || (name === null && ownName === undefined);
        const onDrive = files && canFiles;
        if (isSame && !onDrive) return undefined;
        const patch = { name, ...(onDrive ? { renameFiles: true } : {}) };
        return unsaved(now().edit([{ ref, patch } as unknown as EditItem]));
      }}
      onClose={onClose}
    >
      {canFiles ? (
        <Also
          checked={files}
          onChange={setFiles}
          says={x.t("torrents.rename.files")}
          hint={x.t("torrents.rename.filesHint")}
        />
      ) : null}
    </Ask>
  );
}

function Also({
  checked,
  onChange,
  says,
  hint,
}: {
  checked: boolean;
  onChange: (to: boolean) => void;
  says: string;
  hint: string;
}) {
  return (
    <Label row className="items-start">
      <Checkbox
        checked={checked}
        onCheckedChange={(to) => onChange(to === true)}
        className="mt-0.5"
      />
      <span>
        {says}
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </Label>
  );
}

function CategoryAsk({
  category,
  onMade,
  onClose,
}: {
  /** The one that is changed, or none for a new one. */
  category: TorrentCategory | undefined;
  onMade: (to: To) => void;
  onClose: () => void;
}) {
  const x = useText();
  const now = useStoreNow();
  const ends = useEndsAsk();
  const usual = useTorrentSetting<Sharing>("sharing").value ?? SHARE_BACK;
  const usualFolder = useTorrentSetting<string>("folder").value ?? USUAL;
  const was = category?.spec as
    | { readonly folder?: string; readonly sharing?: Sharing }
    | undefined;
  const [folder, setFolder] = useState(was?.folder);
  const [rule, setRule] = useState(was?.sharing);
  const [move, setMove] = useState(false);
  const inIt = useTorrentCount((t) => category !== undefined && t.category?.id === category.ref.id);
  // Only what lies in its old folder moves, so one that had none moves nothing.
  const canMove =
    inIt > 0 && was?.folder !== undefined && folder !== undefined && folder !== was.folder;
  const save = async (name: string): Promise<Unsaved | "stay" | undefined> => {
    const patch = {
      ...(name === category?.message ? {} : { name }),
      ...(folder === was?.folder ? {} : { folder: folder ?? null }),
      ...(rule === was?.sharing ? {} : { sharing: rule ?? null }),
      ...(canMove && move ? { move: true } : {}),
    };
    if (Object.keys(patch).length === 0) return undefined;
    const changes = [{ ref: category?.ref ?? { _tag: "torrent_category" }, patch }];
    try {
      const r = await ends.inTurn(changes, () =>
        now().edit(changes as unknown as ReadonlyArray<EditItem>),
      );
      if (r === false) return "stay";
      const no = unsavedIn(r);
      const moves = r.results[0]?.notices.find((n) => n.code === "torrents_move");
      if (moves) now().toast({ key: "code.notice.torrents_move", values: moves.params as never });
      const made = (r.results[0]?.created as { readonly id?: string } | undefined)?.id;
      if (no === undefined && made !== undefined) onMade({ id: made, name, folder });
      return no;
    } catch (e) {
      return unsavedBy(e);
    }
  };
  const after = x.t("torrents.ask.after");
  return (
    <Ask
      title={x.t(category ? "torrents.sort.edit" : "torrents.sort.newCategory")}
      about={x.t("torrents.sort.about")}
      name={category?.message ?? ""}
      example={x.t("torrents.sort.example")}
      go={x.t(category ? "torrents.sort.save" : "torrents.sort.make")}
      save={save}
      onClose={onClose}
    >
      <Part label={x.t("torrents.fact.folder")}>
        <FolderBox
          folder={folder ?? usualFolder}
          title={x.t("torrents.sort.pick")}
          save={async (to) => void setFolder(to)}
          onRefused={() => {}}
        />
        {folder === undefined ? (
          <p className="text-xs text-muted-foreground">{x.t("torrents.limits.usual")}</p>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="-ms-2 self-start"
            onClick={() => setFolder(undefined)}
          >
            {x.t("torrents.sort.usualFolder")}
          </Button>
        )}
        {canMove ? (
          <Also
            checked={move}
            onChange={setMove}
            says={x.t("torrents.sort.move", { count: inIt })}
            hint={x.t("torrents.sort.moveHint")}
          />
        ) : null}
      </Part>
      <Part label={after}>
        <OneOf
          label={after}
          value={rule === undefined ? "usual" : kindOfSharing(rule)}
          options={[
            { key: "usual", label: x.t("torrents.limits.usual") },
            ...kindsOfSharing.map((key) => ({ key, label: x.t(`torrents.ask.${key}`) })),
          ]}
          onPick={(to) =>
            setRule(
              to === "usual"
                ? undefined
                : // Its own numbers stay where it has some.
                  ruleOfKind(to, backOf(was?.sharing ?? usual)),
            )
          }
        />
      </Part>
      {ends.dialog}
    </Ask>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span aria-hidden className="text-sm font-medium">
        {label}
      </span>
      {children}
    </div>
  );
}

// ---- Menus.

// What no id or tag is, for several that differ.
const MIXED = "\n";

/** The category and the tags of `ts`, each under a line of their menu; drawn only while that is open. */
export function SortingItems({ ts, acts }: { ts: ReadonlyArray<Torrent>; acts: Sorting }) {
  const x = useText();
  const categories = inOrder(useTorrentCategories() ?? [], x.lang);
  const tags = tagsOf(useTorrents() ?? [], x.lang);
  const ids = new Set(ts.map((t) => t.category?.id ?? NONE));
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Folder aria-hidden />
          {x.t("table.category")}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-w-72 min-w-48">
          <DropdownMenuRadioGroup
            value={ids.size === 1 ? [...ids][0] : MIXED}
            onValueChange={(id) => {
              const c = categories.find((q) => q.ref.id === id);
              void acts.categorise(ts, c && toOf(c));
            }}
          >
            {[{ id: NONE, name: x.t("torrents.narrow.none") }, ...categories.map(toOf)].map((c) => (
              <DropdownMenuRadioItem key={c.id} closeOnClick value={c.id}>
                <bdi className="truncate">{c.name}</bdi>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => acts.newCategory(ts)}>
            <Plus aria-hidden />
            {x.t("torrents.sort.newCategoryAsk")}
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Tag aria-hidden />
          {x.t("table.tags")}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-w-72 min-w-48">
          {tags.map((tag) => {
            const having = ts.filter((t) => itsTag(t, tag) !== undefined).length;
            const on = having === ts.length;
            return (
              <DropdownMenuCheckboxItem
                key={tag}
                closeOnClick={false}
                checked={on}
                mixed={having > 0 && !on}
                onCheckedChange={() => void acts.tag(ts, tag, !on)}
              >
                <bdi className="truncate">{tag}</bdi>
              </DropdownMenuCheckboxItem>
            );
          })}
          {tags.length > 0 ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onClick={() => acts.newTag(ts)}>
            <Plus aria-hidden />
            {x.t("torrents.sort.newTagAsk")}
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

/** What a category or a tag offers, over the torrents `ts` that have it. */
export function GroupItems({
  ts,
  acts,
  category,
  tag,
}: {
  ts: ReadonlyArray<Torrent>;
  acts: Sorting & { readonly run: (ts: ReadonlyArray<Torrent>, code: string) => unknown };
  category?: TorrentCategory | undefined;
  tag?: string;
}) {
  const x = useText();
  const all = (["pause", "resume"] as const).filter((code) => offeredOn(ts, code));
  return (
    <>
      {category ? (
        <DropdownMenuItem onClick={() => acts.editCategory(category)}>
          <Pencil aria-hidden />
          {x.t("torrents.sort.editAsk")}
        </DropdownMenuItem>
      ) : null}
      {all.map((code) => (
        <DropdownMenuItem key={code} onClick={() => void acts.run(ts, code)}>
          <ActionIcon code={code} />
          {x.t(`torrents.sort.${code}All`)}
        </DropdownMenuItem>
      ))}
      {category || all.length > 0 ? <DropdownMenuSeparator /> : null}
      <DropdownMenuItem
        onClick={() =>
          void (category ? acts.removeCategory(category) : acts.dropTag(ts, tag ?? NONE))
        }
      >
        <Trash2 aria-hidden />
        {x.t(category ? "torrents.sort.remove" : "torrents.sort.removeTag")}
      </DropdownMenuItem>
    </>
  );
}
