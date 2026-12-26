// The sites' lines of the list of which profile a link gets (view/links.ts):
// on Sites, in words with the way to the list; on the list's page, "Give a
// site a profile…", which takes a link or a site's name the core reads
// through its site rules, and Remove all, which forgets every site's once
// asked.  Forgetting offers the core's Undo, which gives each its line again.
import { type FormEvent, type RefObject, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { lists } from "@/lib/direction";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, type Site, type WriteReport, useStore } from "@/store";
import { useLinks, useShowLinks } from "@/view/links";
import { activeProfileOf, profileName, shownProfilesOf } from "@/view/profile";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";

/** Writes each site's profile, `null` forgetting it, in one call. */
function useSetSites() {
  const s = useStore();
  return (items: ReadonlyArray<{ readonly site: string; readonly profile: string | null }>) =>
    s.edit(
      items.map((i) => ({
        ref: { _tag: "site", site: i.site },
        patch: { profile: i.profile },
      })) as never,
    );
}

/** A site to forget, by its key and the host a person knows it by. */
export type SiteNamed = { readonly key: string; readonly host: string };

/**
 * The Undo each forgotten site's report offers, joined into one action whose
 * one write remembers every profile again, with the sites it brings back.
 * Undos whose calls aren't plain edits stay apart.
 */
function undoOf(r: WriteReport) {
  const undone = r.results.flatMap((q) =>
    (q.actions ?? []).filter((a) => a.code === "undo").map((a) => ({ site: q.ref, a })),
  );
  const call = (a: Action) => a.call as { _tag?: string; batch?: ReadonlyArray<unknown> };
  const plain = undone.every(({ a }) => {
    const c = call(a);
    return c._tag === "edit" && Array.isArray(c.batch) && Object.keys(c).length === 2;
  });
  const actions: ReadonlyArray<Action> =
    plain && undone.length > 1
      ? [
          {
            ...undone[0]!.a,
            call: { _tag: "edit", batch: undone.flatMap(({ a }) => call(a).batch!) } as never,
          },
        ]
      : undone.map(({ a }) => a);
  return { actions, sites: undone.map(({ site }) => (site as { site: string }).site) };
}

/**
 * Forgets each of `sites`' profiles in one write, and offers the core's
 * Undo in a toast naming the sites that forgot one.
 */
export function useForget() {
  const s = useStore();
  const x = useText();
  return (sites: ReadonlyArray<SiteNamed>) =>
    s
      .edit(
        sites.map((q) => ({
          ref: { _tag: "site", site: q.key },
          patch: { profile: null },
        })) as never,
      )
      .then((r) => {
        const no = unsavedIn(r);
        if (no) s.toast(unsavedToast(no));
        const undo = undoOf(r);
        if (undo.actions.length === 0) return;
        const hosts = undo.sites.map((k) => sites.find((q) => q.key === k)?.host ?? k);
        s.toast({
          key: "sites.forgotToast",
          values: { count: hosts.length, sites: x.lists().format(hosts) },
          actions: undo.actions,
        });
      })
      .catch((e: unknown) => s.toast(unsavedToast(unsavedBy(e))));
}

/** A site's record as forgetting names it. */
const named = (q: Site): SiteNamed => ({ key: q.ref.site, host: q.hosts[0] ?? q.ref.site });

/** Sites by the hosts a person knows them by, as a list in `lang`. */
const hostsText = (lang: string, sites: ReadonlyArray<Site>) =>
  lists(lang).format(sites.map((q) => named(q).host));

/** Which profile a site's links get, in words, and Change, which opens the list at its line. */
export function SiteProfile({ site }: { site: string }) {
  const x = useText();
  const links = useLinks();
  const show = useShowLinks();
  const id = `site:${site}` as const;
  const line = links.one ? undefined : links.lineOf(id);
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className={cn(line?.on && "text-site")}>
        {line === undefined
          ? links.one
            ? links.nameOf(links.rest)
            : x.t("links.byLink")
          : line.on
            ? links.nameOf(line.profile)
            : x.t("links.profileOff", { profile: links.nameOf(line.profile) })}
      </span>
      <Button
        size="xs"
        variant="outline"
        aria-label={x.t("links.changeFor", { line: x.name.site(site) })}
        onClick={() => show(line === undefined ? [] : [id])}
      >
        {x.t("links.change")}
      </Button>
    </span>
  );
}

/**
 * "Give a site a profile…" and "Remove all": the first takes a link or
 * a site's name, as the core's site rules read it, and a profile. `giveRef`:
 * the first's button, for the focus of a row that goes.
 */
export function SiteProfileActions({ giveRef }: { giveRef?: RefObject<HTMLButtonElement | null> }) {
  const s = useStore();
  const x = useText();
  const set = useSetSites();
  const forget = useForget();
  const [open, setOpen] = useState(false);
  // Remove all's question, and the button focus goes to once every site forgot.
  const [asking, setAsking] = useState(false);
  const forgot = useRef(false);
  const own = useRef<HTMLButtonElement>(null);
  const setFor = giveRef ?? own;
  const [word, setWord] = useState("");
  const [profile, setProfile] = useState<string>();
  const [error, setError] = useState<string>();
  const shown = shownProfilesOf(s.profiles);
  const yours = activeProfileOf(s.profiles, s.prefs.activeProfile);
  const pick = profile ?? yours?.ref.key;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!word.trim() || pick === undefined) return;
    try {
      const report = await set([{ site: word.trim(), profile: pick }]);
      const skipped = report.results[0]?.skipped ?? [];
      if (report.results[0]?.outcome === "refused" || skipped.length) {
        setError(
          skipped.some((k) => k.path === undefined && k.code === "not_found")
            ? x.t("sites.notASite")
            : (skipped[0]?.message ?? x.t("sites.notASite")),
        );
        return;
      }
      setOpen(false);
      setWord("");
      setProfile(undefined);
      setError(undefined);
    } catch (err) {
      s.toast(unsavedToast(unsavedBy(err)));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setError(undefined);
        }}
      >
        <PopoverTrigger
          render={<Button ref={setFor} variant="outline" size="sm" data-give-profile />}
        >
          <Plus aria-hidden />
          {x.t("sites.setFor")}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(26rem,calc(100vw-2rem))] gap-3 p-3">
          <PopoverHeader>
            <PopoverTitle>{x.t("sites.setTitle")}</PopoverTitle>
            <PopoverDescription>{x.t("sites.setHint")}</PopoverDescription>
          </PopoverHeader>
          <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)}>
            <Input
              autoFocus
              value={word}
              onChange={(e) => {
                setWord(e.target.value);
                setError(undefined);
              }}
              placeholder={x.t("sites.setPlaceholder")}
              aria-label={x.t("sites.setPlaceholder")}
              aria-invalid={error !== undefined}
              dir="auto"
            />
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
            <Select value={pick ?? ""} onValueChange={(v) => setProfile(v as string)}>
              <SelectTrigger size="sm" aria-label={x.t("sites.setProfile")} className="w-full">
                <SelectValue>
                  {pick === undefined
                    ? ""
                    : profileName(x.t, s.profiles.find((p) => p.ref.key === pick) ?? yours!)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                {shown.map((p) => (
                  <SelectItem key={p.ref.key} value={p.ref.key}>
                    {profileName(x.t, p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" size="sm" className="self-end" disabled={!word.trim()}>
              {x.t("sites.set")}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      {/* One site's row has its own Remove. */}
      {s.sites.length > 1 || asking ? (
        <Dialog
          open={asking}
          onOpenChange={(o) => {
            if (o) forgot.current = false;
            setAsking(o);
          }}
        >
          <DialogTrigger render={<Button variant="outline" size="sm" />}>
            {x.t("sites.forgetAll", { count: s.sites.length })}
          </DialogTrigger>
          <DialogContent
            className="sm:max-w-md"
            finalFocus={() => (forgot.current ? setFor.current : true)}
          >
            <DialogHeader>
              <DialogTitle>{x.t("sites.forgetAllTitle", { count: s.sites.length })}</DialogTitle>
              <DialogDescription>
                {x.t("sites.forgetAllText", {
                  count: s.sites.length,
                  sites: hostsText(x.lang, s.sites),
                  yours: yours ? profileName(x.t, yours) : "",
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(false)}>
                {x.t("common.cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  forgot.current = true;
                  setAsking(false);
                  void forget(s.sites.map(named));
                }}
              >
                {x.t("sites.forgetAll", { count: s.sites.length })}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
