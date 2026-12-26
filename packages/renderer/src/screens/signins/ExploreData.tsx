// Explore's own data, in Sites beside Explore: Clear removes everything
// Explore's session holds, and the list shows its cookies the way a browser
// does (every site Explore met reaches the core, a bank's included,
// though only sites with a rule show in the sign-ins list). Names only,
// never a cookie's value. Desktop only: the browser has no Explore.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ExploreCookie, ExploreCookieId } from "@arroxy/client/explore";
import { groupCookies } from "@arroxy/client/exploreCookies";
import { useText } from "@/i18n";
import { arroxyView } from "@/screens/explore/viewHistory";
import { type Explore, useStore } from "@/store";

const idOf = ({ name, domain, path }: ExploreCookie): ExploreCookieId => ({ name, domain, path });
const keyOf = (c: ExploreCookieId) => `${c.domain}\n${c.path}\n${c.name}`;

/** Clear Explore's data, and the list of its cookies; nothing in a browser. */
export function ExploreData() {
  const s = useStore();
  if (!s.explore) return null;
  return <Buttons explore={s.explore} />;
}

function Buttons({ explore }: { explore: Explore }) {
  const x = useText();
  const s = useStore();
  const [asking, setAsking] = useState(false);
  const [listing, setListing] = useState(false);
  const [busy, setBusy] = useState(false);
  const clear = async () => {
    setBusy(true);
    try {
      arroxyView.reset();
      await explore.do({ _tag: "clearData" });
      s.toast({ key: "signIns.data.cleared" });
    } catch {
      s.toast({ key: "signIns.data.notCleared" });
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{x.t("signIns.data.hint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setListing(true)}>
          {x.t("signIns.data.show")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
          <Trash2 aria-hidden />
          {x.t("signIns.data.clear")}
        </Button>
      </div>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{x.t("signIns.data.clearTitle")}</DialogTitle>
            <DialogDescription>{x.t("signIns.data.clearHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {/* It can't stop a clear that has begun. */}
            <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              {x.t("common.cancel")}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void clear()}>
              {x.t("signIns.data.clear")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={listing} onOpenChange={setListing}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{x.t("signIns.data.title")}</DialogTitle>
            <DialogDescription>{x.t("signIns.data.listHint")}</DialogDescription>
          </DialogHeader>
          {listing ? <Cookies explore={explore} /> : null}
          <DialogFooter>
            <Button onClick={() => setListing(false)}>{x.t("common.done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Cookies({ explore }: { explore: Explore }) {
  const x = useText();
  const [jar, setJar] = useState<ReadonlyArray<ExploreCookie>>();
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const load = () =>
    explore.cookies().then(
      (c) => (setJar(c), setFailed(false)),
      () => setFailed(true),
    );
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- read on opening
  useEffect(() => void load(), []);
  // Once a Remove lands, its row leaves, the focused button with it, and the
  // dialog would take the focus to itself; while the focus is still on it,
  // it moves first to the next Remove that stays, else the one before, else
  // the search box, so a keyboard user keeps their place.
  const remove = (from: HTMLElement, ids: ReadonlyArray<ExploreCookieId>) =>
    explore.do({ _tag: "removeCookies", cookies: ids }).then(() => {
      if (document.activeElement === from) {
        const gone = from.closest("li");
        const all = [...(list.current?.querySelectorAll<HTMLElement>("button[data-remove]") ?? [])];
        const stays = (b: HTMLElement) => !gone?.contains(b);
        const at = all.indexOf(from);
        (
          all.slice(at + 1).find(stays) ??
          all.slice(0, at).findLast(stays) ??
          search.current
        )?.focus();
      }
      return load();
    }, load);
  // A found site opens by itself, so a search shows the cookies it matched.
  const sites = useMemo(() => groupCookies(jar ?? [], q), [jar, q]);
  if (failed) return <p className="text-sm text-muted-foreground">{x.t("signIns.data.failed")}</p>;
  if (jar === undefined) return null;
  return (
    <div className="flex flex-col gap-3">
      <Input
        ref={search}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={x.t("signIns.data.search")}
        aria-label={x.t("signIns.data.search")}
      />
      {sites.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {x.t(jar.length === 0 ? "signIns.data.empty" : "signIns.data.noMatch")}
        </p>
      ) : (
        <ul ref={list} className="max-h-[45vh] divide-y overflow-y-auto rounded-lg border">
          {sites.map((g) => {
            const shown = q !== "" || open.has(g.site);
            return (
              <li key={g.site} className="text-sm">
                <div className="flex items-center gap-2 px-3 py-2">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={shown}
                    aria-label={x.t("signIns.data.expand", { site: g.site })}
                    onClick={() =>
                      setOpen((o) => {
                        const n = new Set(o);
                        if (!n.delete(g.site)) n.add(g.site);
                        return n;
                      })
                    }
                  >
                    <ChevronRight
                      className={shown ? "rotate-90" : "rtl:-scale-x-100"}
                      aria-hidden
                    />
                  </Button>
                  <bdi className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
                    {g.site}
                  </bdi>
                  <span className="text-xs text-muted-foreground">
                    {x.t("signIns.data.count", { count: g.cookies.length })}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    data-remove
                    aria-label={x.t("signIns.data.removeSite", { site: g.site })}
                    onClick={(e) => void remove(e.currentTarget, g.cookies.map(idOf))}
                  >
                    {x.t("signIns.data.remove")}
                  </Button>
                </div>
                {shown ? (
                  <ul className="divide-y border-t bg-muted/30">
                    {g.cookies.map((c) => (
                      <li key={keyOf(c)} className="flex items-center gap-2 py-1.5 pe-3 ps-12">
                        <div className="min-w-0 flex-1">
                          <bdi className="block font-mono text-xs [overflow-wrap:anywhere]">
                            {c.name}
                          </bdi>
                          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            {c.domain}
                            {c.path}
                            {" · "}
                            {c.expires === undefined
                              ? x.t("signIns.data.session")
                              : x.t("signIns.data.expires", { when: x.relative(c.expires) })}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          data-remove
                          aria-label={x.t("signIns.data.removeCookie", { name: c.name })}
                          onClick={(e) => void remove(e.currentTarget, [idOf(c)])}
                        >
                          {x.t("signIns.data.remove")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
