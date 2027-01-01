// The folders of videos and music a person added to the Library: what the
// window does with them, each verb the action the core offers on the folder.
import { useText } from "@/i18n";
import { type Action, type OwnFolder, useOff, useStoreNow } from "@/store";
import { useAct } from "./action";
import { FOLDERS, useItemPane } from "./nav";
import { usePick } from "./pick";
import { unsavedIn, unsavedToast } from "./refused";

/** Whether this core has them: a release may turn them off until they are ready. */
export const useOwnFoldersOn = (): boolean => useOff()?.has("own_folders") === false;

/** A folder's name, its path's last part, as the Library calls it. */
export const folderTitle = (f: OwnFolder) => f.message;
/** What the core offers on the folder under `code`. */
export const offers = (f: OwnFolder, code: string): Action | undefined =>
  (f.actions as ReadonlyArray<Action>).find((a) => a.code === code);
/** A site as the Library names it: files of the person's own that name none are of their folders. */
export const librarySite =
  (x: Pick<ReturnType<typeof useText>, "t" | "name">) =>
  (key: string): string =>
    key === "folder" ? x.t("library.folders.yours") : x.name.site(key);
export const useLibrarySite = () => librarySite(useText());
/** Those Sync looks through: one whose drive is away is left alone. */
export const syncable = (folders: ReadonlyArray<OwnFolder>) =>
  folders.filter((f) => !f.driveAway && offers(f, "sync_folder") !== undefined);

export function useFolderActs() {
  const now = useStoreNow();
  const act = useAct();
  const pick = usePick();
  const x = useText();
  const pane = useItemPane();
  const press = async (f: OwnFolder, code: string) => {
    const a = offers(f, code);
    return a === undefined ? undefined : act(a);
  };
  return {
    /** Runs what the core offers on `f` under `code`. */
    press,
    /** Asks for a folder and adds it, which starts reading it; one the core doesn't take is said why. */
    add: async () => {
      const r = await pick("folder", x.t("library.folders.pick"), {
        use: async (path) => {
          const add = {
            code: "add_folder",
            message: "",
            call: { _tag: "edit", batch: [{ ref: { _tag: "own_folder" }, patch: { path } }] },
          } as unknown as Action;
          const unsaved = unsavedIn(await now().send(add));
          return unsaved ? { unsaved } : { done: path };
        },
      });
      if (r && "unsaved" in r) now().toast(unsavedToast(r.unsaved));
      // Folders says how the reading goes and which courses it found, to be corrected there.
      else if (r) pane.show(FOLDERS);
    },
    /** Says whether the folder at `path` in `f` is a course. */
    course: (f: OwnFolder, path: string, is: boolean) =>
      act({
        code: is ? "make_course" : "not_a_course",
        message: "",
        call: { _tag: "edit", batch: [{ ref: f.ref, patch: { course: { path, is } } }] },
      } as unknown as Action),
    /** Looks through these for new, changed and gone files. */
    sync: (folders: ReadonlyArray<OwnFolder>) => {
      const batch = syncable(folders).map((f) => ({ ref: f.ref, patch: { sync: true } }));
      const all = { code: "sync_folder", message: "", call: { _tag: "edit", batch } };
      return act(all as unknown as Action);
    },
  };
}
