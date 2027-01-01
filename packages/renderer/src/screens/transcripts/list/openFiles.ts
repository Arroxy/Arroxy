// Videos and sounds of the person's own, opened by themselves: picked, or
// dropped anywhere on the page.  The core reads each and changes none.  One
// opens at its text; of several, the Library shows them.
import { useEffect, useRef, useState } from "react";
import { useText } from "@/i18n";
import { type FileOwner, useStoreNow, type WriteReport } from "@/store";
import { useGo } from "@/view/nav";
import { placeOf } from "@/view/openText";
import { type Used, usePickFiles } from "@/view/pick";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";

/** How many files one write names: each is read before it answers. */
const AT_ONCE = 10;

/**
 * `on`: whether this core opens files at all.  `shows` leads to several just
 * opened.  Answers
 * `pick`, how many are being `opening`, and whether files hang `over` the page.
 */
export function useOpenFiles(on: boolean, shows: () => void) {
  const x = useText();
  const now = useStoreNow();
  const go = useGo();
  const ask = usePickFiles();
  const [opening, setOpening] = useState(0);
  const [over, setOver] = useState(false);

  const open = async (paths: ReadonlyArray<string>): Promise<Used<true>> => {
    setOpening((n) => n + paths.length);
    const results: Array<WriteReport["results"][number]> = [];
    try {
      for (let i = 0; i < paths.length; i += AT_ONCE) {
        const batch = paths
          .slice(i, i + AT_ONCE)
          .map((path) => ({ ref: { _tag: "found_file" as const }, patch: { path } }));
        results.push(...(await now().edit(batch as never)).results);
      }
      const opened = new Map(
        results.flatMap(({ created }) =>
          created?._tag === "found_file" || created?._tag === "result"
            ? [[(created as FileOwner).id, created as FileOwner] as const]
            : [],
        ),
      );
      const at = await now().textsAt([...opened.values()]);
      const refused = unsavedIn({ results });
      if (at.length === 1 && refused === undefined) go("transcripts", placeOf(at[0]!));
      else if (at.length > 0) {
        shows();
        now().toast({ key: "transcripts.opened", values: { count: at.length } });
      }
      return refused === undefined ? { done: true } : { unsaved: refused };
    } catch (e) {
      return { unsaved: unsavedBy(e) };
    } finally {
      setOpening((n) => n - paths.length);
    }
  };
  const told = (r: Used<true> | undefined) => {
    if (r === undefined || !("unsaved" in r)) return;
    const { unsaved } = r;
    now().toast(
      !("lines" in unsaved)
        ? unsavedToast(unsaved)
        : unsaved.lines.length === 1
          ? { key: "toast.notOpened", heading: unsaved.lines[0]! }
          : { key: "toast.notOpened", lines: unsaved.lines },
    );
  };

  const dropped = (files: ReadonlyArray<File>) => {
    const { pathOf, toast } = now();
    if (pathOf === undefined) return void toast({ key: "transcripts.dropInApp" });
    const paths = files.map(pathOf).filter((p) => p !== "");
    if (paths.length > 0) void open(paths).then(told);
  };
  const latest = useRef(dropped);
  latest.current = dropped;
  useEffect(() => {
    if (!on) return;
    const holds = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true;
    const hang = (e: DragEvent) => {
      // A box in the side pane that takes files has them.
      if (e.defaultPrevented || !holds(e)) return setOver(false);
      e.preventDefault();
      setOver(true);
    };
    const leave = (e: DragEvent) => e.relatedTarget === null && setOver(false);
    const drop = (e: DragEvent) => {
      setOver(false);
      if (e.defaultPrevented || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      latest.current([...e.dataTransfer.files]);
    };
    window.addEventListener("dragover", hang);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", hang);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [on]);
  return { pick: () => void ask(x.t("transcripts.open"), open).then(told), opening, over };
}
