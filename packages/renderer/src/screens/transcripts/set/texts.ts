import { useCounts } from "@/store";

/** How many of a list's videos have a text, and how many could; undefined until both are counted. */
export function useTexts(list: { readonly site: string; readonly id: string }) {
  const of = (transcript: ReadonlyArray<string>) => ({
    _tag: "item",
    where: { list: [{ site: list.site, id: list.id }], transcript },
  });
  const kept = useCounts(of(["kept"]), "isList");
  const all = useCounts(of(["kept", "none"]), "isList");
  const sum = (c: typeof kept) => c?.reduce((n, g) => n + g.count, 0);
  const [have, total] = [sum(kept), sum(all)];
  return have === undefined || total === undefined ? undefined : { have, total };
}
