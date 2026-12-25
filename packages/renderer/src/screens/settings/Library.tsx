// Settings › Library: the folders Arroxy looks in for a moved file, beside
// those it downloads into (the setting `library.look_in`), each with Remove,
// and Add folder. Find it adds a picked file's folder on its own, so the
// list may grow without the user opening it.
import { useRef, useState } from "react";
import { isPlace } from "@arroxy/contract/base";
import { PathEnd } from "@/components/coded";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { type Setting, useStore } from "@/store";
import { useValueText } from "@/screens/choices/words";
import { usePick } from "@/view/pick";
import { unsaved, type Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";

const key = "library.look_in";

const foldersOf = (r: Setting): ReadonlyArray<string> => {
  const v = (r.spec as { value?: unknown }).value ?? r.shipped;
  return Array.isArray(v) ? v.filter((f): f is string => typeof f === "string") : [];
};

export function LibrarySection() {
  const s = useStore();
  const x = useText();
  const value = useValueText();
  const pick = usePick();
  const [why, setWhy] = useState<Unsaved>();
  const r = s.settings.find((q) => q.ref.key === key);
  // A write made after a chooser closes starts from the record as it is
  // then, since Find it may have added a folder while the chooser was open.
  const latest = useRef(r);
  latest.current = r;
  const addButton = useRef<HTMLButtonElement>(null);
  if (!r || r.notBuilt !== undefined) return null;
  const fixed = r.managedBy !== undefined;
  const folders = foldersOf(r);
  const name = x.t(`code.setting.${key}`, { defaultValue: r.message });
  // Writes the whole list at the revision it was read from, so a folder
  // Find it added meanwhile is refused as changed, never dropped.
  const write = (from: Setting, next: ReadonlyArray<string>) =>
    unsaved(
      s.edit([
        {
          ref: from.ref,
          patch: { value: next.length ? next : null },
          revision: from.revision,
        } as never,
      ]),
    );
  const add = () => {
    setWhy(undefined);
    void pick("folder", x.t("settings.lookInAddTitle"), {
      use: async (folder) => {
        const now = latest.current;
        if (!now) return { done: folder };
        const had = foldersOf(now);
        if (had.includes(folder)) return { done: folder };
        const no = await write(now, [...had, folder]);
        return no ? { unsaved: no } : { done: folder };
      },
    }).then((used) => used && "unsaved" in used && setWhy(used.unsaved));
  };
  // Takes out the one row pressed; focus goes to Add folder, as the row goes.
  const remove = (at: number) => {
    setWhy(undefined);
    addButton.current?.focus();
    void write(
      r,
      folders.filter((_, i) => i !== at),
    ).then(setWhy);
  };
  const shown = (f: string) => value("folder", f);
  return (
    <Group title={x.t("settings.movedFiles")}>
      <Row
        label={name}
        also={x.t("settings.also.library.look_in")}
        hint={
          r.managedBy ? x.t("settings.managed", { owner: r.managedBy }) : x.t("settings.lookInHint")
        }
      >
        <Button ref={addButton} size="sm" variant="outline" disabled={fixed} onClick={add}>
          {x.t("settings.lookInAdd")}
        </Button>
        {why ? <UnsavedLine why={why} id={`${key}-unsaved`} /> : null}
      </Row>
      {folders.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{x.t("settings.lookInNone")}</p>
      ) : (
        <ul aria-label={name}>
          {folders.map((f, i) => (
            <li
              // A list the CLI wrote may hold one folder twice.
              key={`${i}:${f}`}
              className="flex items-center gap-3 border-t px-4 py-2 first:border-t-0 text-sm"
            >
              {isPlace(f) ? (
                <span className="min-w-0 flex-1 truncate">{shown(f)}</span>
              ) : (
                <PathEnd path={f} className="min-w-0 flex-1 text-xs" />
              )}
              <Button
                size="xs"
                variant="outline"
                disabled={fixed}
                aria-label={x.t("settings.lookInRemove", { folder: shown(f) })}
                onClick={() => remove(i)}
              >
                {x.t("settings.lookInRemoveShort")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}
