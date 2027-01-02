// The sites whose sign-in the person lets Arroxy use from this browser: each
// turned on by a press of theirs, read from the one container or profile that
// press came from, and sent when the core asks for it.
//
// Callers can rely on:
// - **Cookies are read only to be sent,** for one site at a time: at a press
//   (`use`, `again`), or as a download of ours is about to go out with them.
//   They are never kept here, nor said in an answer.
// - **It listens from when a download of ours may have begun** (`begun`) until all
//   have ended, so that Arroxy can ask for them; one that wants them sooner waits
//   for that there.
// - **Nothing of a private window is read,** and a site's sign-in comes from no
//   container but the one it was turned on in.
// - **What Arroxy has from here is listed here:** it is noted before the cookies
//   go out, and none go where the browser couldn't save that, so neither a line
//   that breaks nor the browser closing leaves any there unseen.  A list it
//   couldn't read is never written over.
// - **The person's last press for a site wins,** whatever is still under way.
// - **Stopped ends only on Arroxy's own word:** until it says that it has nothing
//   from here, the site is listed as stopping, and it is told again whenever it
//   may be there, though never opened for it.  The permission goes back at once,
//   with the last site that needs it.
// - **A copy of this browser's profile is another browser:** told by Arroxy that
//   two go by the same name, each forgets its sites, takes a name of its own and
//   asks the person again.
// - **What the browser allowed for nothing goes back,** also where our window had
//   closed before the person said yes.

import type { Browser, Cookie, Tab } from "../browser.ts";
import type { Answer, Channel } from "../channel.ts";
import type { SignedIn } from "../kinds.ts";
import type { Alarms } from "./alarms.ts";
import type { No } from "./desk.ts";
import type { Permits } from "./permits.ts";
import type { Places, Says } from "./places.ts";
import { cookiesNeed, EVERY, originsOf } from "./settings.ts";

/** What the person wants of one site: that Arroxy uses its sign-in from here, or stops. */
interface Kept {
  readonly site: string;
  readonly domains: ReadonlyArray<string>;
  readonly unsure?: true;
  readonly is: "on" | "stopping";
  /** The browser's name for the container or profile's cookies. */
  readonly store: string;
  /** Where Arroxy may have it from: one while it is on, and each that isn't known to be gone while it stops. */
  readonly places: ReadonlyArray<string>;
}
/** What the core says of a site's sign-in (the contract's `ExtensionSignIn`). */
interface Its {
  readonly ref: { readonly site: string };
  readonly domains?: ReadonlyArray<string>;
  readonly unsure?: true;
  readonly state?: "kept" | "signed_out" | "unread" | undefined;
  /** The name it asked by, where Arroxy has another for the site by now. */
  readonly was?: string;
  /** Another browser goes by our name, or may. */
  readonly twin?: "met" | "maybe";
  readonly wanted?: true;
}
/** The sites asked about, and the places here that Arroxy may have them from. */
interface Where {
  readonly ids: ReadonlyArray<string>;
  readonly places: ReadonlyArray<string>;
}
/** A site as the core names it, and what its cookies are of. */
export interface About {
  readonly site: string;
  readonly domains: ReadonlyArray<string>;
  readonly unsure?: true;
}
/** As many as the core takes in one push. */
const MOST = 1000;
/** How often the core is asked whether a download of ours is still to end. */
const LOOK_MS = 60_000;
/** How long a press may take to reach us once the browser allowed what it needs. */
const LATE_MS = 10_000;
/** How often Arroxy is told of a Stop it hasn't heard yet, in minutes, and where it seems not to be installed. */
const AGAIN_MIN = 1;
const MISSING_MIN = 60;
/** The browser couldn't save it, so it wasn't done. */
const NOT_SAVED: No = { no: "not_saved" };

type Obj = { readonly [k: string]: unknown };
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const listIn = (x: unknown): ReadonlyArray<unknown> => (Array.isArray(x) ? x : []);
const isText = (x: unknown): x is string => typeof x === "string";
const isKept = (x: unknown): x is Kept =>
  isObj(x) &&
  isText(x["site"]) &&
  isText(x["store"]) &&
  (x["is"] === "on" || x["is"] === "stopping") &&
  [x["domains"], x["places"]].every((l) => Array.isArray(l) && l.every(isText));
/** A cookie as Arroxy takes it: a dot before its domain says that subdomains get it too. */
const wire = (c: Cookie): Obj => {
  const host = c.domain.replace(/^\./, "");
  const until = c.expirationDate === undefined ? undefined : new Date(c.expirationDate * 1000);
  return {
    name: c.name,
    value: c.value,
    domain: c.hostOnly ? host : `.${host}`,
    path: c.path,
    ...(until === undefined || Number.isNaN(until.getTime())
      ? {}
      : { expires: until.toISOString() }),
    ...(c.secure ? { secure: true } : {}),
    ...(c.httpOnly ? { httpOnly: true } : {}),
  };
};

export const makeSignIns = (
  b: Browser,
  channel: Channel,
  permits: Permits,
  places: Places,
  alarms: Alarms,
  changed: () => void,
) => {
  const area = b.storage.local;
  let all: ReadonlyArray<Kept> = [];
  const on = () => all.filter((s) => s.is === "on");
  const at = (site: string) => all.find((s) => s.site === site);
  /** The domains of those a press is turning on, by its site. */
  const taking = new Map<string, ReadonlyArray<string>>();
  /** How often each site was stopped, so a press that was under way knows that it is over. */
  const stops = new Map<string, number>();
  const states = new Map<string, Its["state"]>();
  let isRead = true;
  /** What was forgotten as all began anew (`anew`) is off the disk too: until then a permission that went back would read as the person's Stop at the next start. */
  let isAnew = true;
  const ready = Promise.all([area.get("signIns"), places.named("")]).then(
    ([kept, ours]) => {
      const those = listIn(kept["signIns"]).filter(isKept);
      isRead = ours !== undefined || !those.length;
      // Arroxy forgot what was given by another name (`anew`), though that wasn't saved here.
      if (ours !== undefined) all = those.filter((s) => s.places.every((p) => p.startsWith(ours)));
    },
    () => void (isRead = false),
  );
  permits.neededBy({
    ready,
    origins: () =>
      isRead && isAnew
        ? [...on().map((s) => s.domains), ...taking.values()].flat().flatMap(originsOf)
        : undefined,
  });
  /** Has Arroxy told of each Stop it may not have heard, a while from now. */
  const again = () => {
    if (!all.some((s) => s.is === "stopping")) return;
    const delayInMinutes = channel.standing().is === "missing" ? MISSING_MIN : AGAIN_MIN;
    alarm.in(delayInMinutes);
  };
  /** From now on these are all there are; answers whether the browser saved it. */
  const keep = async (those: ReadonlyArray<Kept>): Promise<boolean> => {
    if (!isRead) return false;
    all = those;
    follow();
    changed();
    again();
    return area.set({ signIns: all }).then(
      () => (isAnew = true),
      () => false,
    );
  };
  /** Puts `s` in the place of `site`'s, whatever its own name, or takes that out. */
  const note = (site: string, s?: Kept): Promise<boolean> =>
    keep([...all.filter((x) => x.site !== site && x.site !== s?.site), ...(s ? [s] : [])]);

  /** One thing at a time for each site, or what was sent before a Stop could reach Arroxy after it. */
  const turns = new Map<string, Promise<unknown>>();
  const inTurn = <T>(site: string, does: () => Promise<T>): Promise<T> => {
    const mine = (turns.get(site) ?? Promise.resolve()).then(does, does);
    turns.set(site, mine);
    const over = () => {
      if (turns.get(site) === mine) turns.delete(site);
    };
    mine.then(over, over);
    return mine;
  };

  const noOf = (a: Answer): No => ({
    no:
      "refused" in a
        ? (a.refused.problems?.[0]?.code ?? "refused")
        : "failed" in a && a.failed !== "not_ready"
          ? a.failed
          : channel.standing().is,
  });
  const look = async (site: string): Promise<About | No> => {
    const a = await channel.call("get", { ref: { _tag: "signin", site } });
    if (!("ok" in a)) return noOf(a);
    const its = a.ok as Its;
    return its.domains === undefined
      ? { no: "no_sign_in" }
      : {
          site: its.ref.site,
          domains: its.domains,
          ...(its.unsure === true ? { unsure: true } : {}),
        };
  };
  /** Another browser went by the name of `place` too: Arroxy has nothing of either's any more, and all begins anew here. */
  const anew = async (place: string) => {
    // What the person stopped here goes back to its own setting first, not to no one.
    for (const s of all)
      if (s.is === "stopping" && !taking.has(s.site))
        for (const from of s.places) {
          const no = await push(s.site, from, await places.says(), [], { stop: true });
          // Arroxy tells of it again with the next call.
          if (no && no.no !== "not_held") return;
        }
    let gone: ReadonlyArray<Kept> = [];
    let saved: Promise<boolean> | undefined;
    await places.renew(place, () => {
      gone = all;
      states.clear();
      isAnew = false;
      saved = keep([]);
    });
    await saved;
    await giveBack(gone.flatMap((s) => s.domains).flatMap(originsOf));
  };
  /** What Arroxy says of the sign-ins it has from `where`. */
  const told = async (where: Where): Promise<ReadonlyArray<Its> | No> => {
    const of = { _tag: "signin", where: { ...where, ...(await places.says()) } };
    const a = await channel.call("find", { of });
    if (!("ok" in a)) return noOf(a);
    const its = listIn(isObj(a.ok) ? a.ok["records"] : undefined) as ReadonlyArray<Its>;
    if (its.some((r) => r.twin === "met")) await anew(where.places[0]!);
    return its;
  };
  /** What became of the one of `site` from `place`; no state where Arroxy has none. */
  const stateOf = async (
    site: string,
    place: string,
  ): Promise<{ readonly state: Its["state"] } | No> => {
    const its = await told({ ids: [site], places: [place] });
    return "no" in its ? its : { state: its[0]?.state };
  };
  /** Sends one at once, so that nothing said since it was made ready goes unheard; `still`: whether it may yet go, where the line has it wait. */
  const push = async (
    site: string,
    place: string,
    said: Says,
    cookies: ReadonlyArray<Cookie>,
    how: { readonly pressed?: true; readonly stop?: true } = {},
    still?: () => boolean,
  ): Promise<No | undefined> => {
    const push = {
      source: "extension",
      cookies: cookies.slice(0, MOST).map(wire),
      userAgent: navigator.userAgent,
      place,
      ...said,
      ...how,
    };
    const batch = [{ ref: { _tag: "signin", site }, patch: { push } }];
    const a = await channel.call("edit", { batch }, still);
    if (!("ok" in a)) return noOf(a);
    const [r] = listIn(isObj(a.ok) ? a.ok["results"] : undefined);
    const [skip] = listIn(isObj(r) ? r["skipped"] : undefined);
    return isObj(skip) ? { no: String(skip["code"]) } : undefined;
  };
  /** The cookies of `domains` in one container, but those kept for one site inside another. */
  const cookiesOf = async (
    domains: ReadonlyArray<string>,
    store: string,
  ): Promise<ReadonlyArray<Cookie>> => {
    if (!b.cookies) return [];
    const all = await Promise.all(
      domains.map((domain) => b.cookies!.getAll({ domain, storeId: store })),
    );
    return all.flat().filter((c) => c.partitionKey == null && c.storeId === store);
  };
  /** Whether the browser allows it; none where it gave no answer. */
  const allowed = (domains: ReadonlyArray<string>): Promise<boolean | undefined> =>
    b.permissions.contains(cookiesNeed(b, domains)).catch(() => undefined);

  /** Gives back those of `origins` that nothing needs any more. */
  const giveBack = async (origins: ReadonlyArray<string>) => {
    // Every site's too: it may have stayed for one of these alone.
    await permits.giveBack([...origins, ...EVERY]);
    if (!isRead || !isAnew || on().length || taking.size) return;
    const { origins: _, ...rest } = cookiesNeed(b, []);
    await b.permissions.remove(rest).catch(() => false);
  };
  /** Gives back all that nothing needs, once a press that it was allowed for would have reached us. */
  const tidy = () =>
    setTimeout(() => {
      void ready.then(async () => {
        const { origins = [] } = await b.permissions.getAll();
        await giveBack(origins);
      });
    }, LATE_MS);
  b.permissions.onAdded.addListener(tidy);
  tidy();
  /** Tells Arroxy of a site's Stop, in its turn, until it says that it has nothing of it from here. */
  const settle = (site: string) =>
    inTurn(site, async () => {
      for (;;) {
        const s = at(site);
        const [place] = s?.is === "stopping" ? s.places : [];
        if (!s || place === undefined) return;
        const no = await push(site, place, await places.says(), [], { stop: true });
        // One it takes no more from that place is gone, or there from a later press of it.
        const its =
          no === undefined
            ? { state: undefined }
            : no.no === "not_held"
              ? await stateOf(site, place)
              : no;
        if ("no" in its || its.state !== undefined) return again();
        const left = s.places.filter((p) => p !== place);
        await note(site, left.length ? { ...s, places: left } : undefined);
      }
    });
  const settleAll = () => {
    for (const s of all) if (s.is === "stopping") void settle(s.site);
  };
  /** From now on it is to stop, and its permission goes back; answers whether that was saved. */
  const stop = async (s: Kept): Promise<boolean> => {
    states.delete(s.site);
    const saved = note(s.site, { ...s, is: "stopping" });
    await giveBack(s.domains.flatMap(originsOf));
    return saved;
  };
  /** Stops a site's; the answer says so where Arroxy may still have it and the browser's next start won't know of the Stop. */
  const off = async (site: string): Promise<No | undefined> => {
    stops.set(site, (stops.get(site) ?? 0) + 1);
    await ready;
    if (!isRead) return { no: "stop_not_saved" };
    const s = at(site);
    if (s?.is !== "on" && !taking.has(site)) return undefined;
    const isSaved = !s || (await stop(s));
    await settle(site);
    return isSaved || !at(site) ? undefined : { no: "stop_not_saved" };
  };
  const send = (site: string, pressed: boolean): Promise<No | undefined> =>
    inTurn(site, async () => {
      await ready;
      const s = at(site);
      if (s?.is !== "on") return undefined;
      if (!(await places.isSure)) return NOT_SAVED;
      const may = await allowed(s.domains);
      // Taken back in the browser.
      if (may === false) void off(site);
      if (may !== true) return { no: "not_allowed" };
      const cookies = await cookiesOf(s.domains, s.store);
      const said = await places.says();
      // None go out once it was stopped.
      const still = () => at(site) === s;
      if (!still()) return undefined;
      if (pressed && !cookies.length) return { no: "not_signed_in" };
      const no = await push(site, s.places[0]!, said, cookies, pressed ? { pressed } : {}, still);
      if (!still()) return undefined;
      if (no?.no !== "not_held") return no;
      const its = await stateOf(site, s.places[0]!);
      if (!("no" in its) && its.state === undefined && still()) {
        await stop(s);
        void settle(site);
      }
      return no;
    });

  // ---- Hearing when the core wants one.

  const hear = (e: unknown, where: Where) => {
    const r = isObj(e) && isObj(e["record"]) ? (e["record"] as unknown as Its) : undefined;
    if (!r) return;
    if (r.twin === "met") return void anew(where.places[0]!);
    // Another life spoke by our name: if it was another browser's, our next word shows it.
    if (r.twin === "maybe") void told(where);
    const site = r.was ?? r.ref.site;
    const s = at(site);
    if (s?.is !== "on") return;
    if (r.state === undefined || r.was !== undefined)
      // Removed there, or another place has it, or it goes by another name; in its
      // turn, since a press may be turning it on anew.
      return void inTurn(site, async () => {
        if (at(site) !== s) return;
        const { site: to } = r.ref;
        // Of two that are one by now, Arroxy says of the other which it kept.
        if (r.state !== undefined) return note(site, at(to) ?? { ...s, site: to });
        // Something sent before may be on its way yet, so Arroxy is told as of any Stop.
        await stop(s);
        void settle(site);
      });
    states.set(site, r.state);
    changed();
    if (r.wanted === true) void send(site, false).catch(() => {});
  };
  const whereOf = (those: ReadonlyArray<Kept>): Where => ({
    ids: those.map((s) => s.site).sort(),
    places: [...new Set(those.flatMap((s) => s.places))].sort(),
  });
  /** A window shows the sites; and a download of ours hasn't ended, as far as the core said last. */
  const why = { shown: false, going: false };
  let following = { key: "", stop: () => {} };
  const follow = () => {
    const where = whereOf(why.shown || why.going ? on() : []);
    const key = where.ids.length ? JSON.stringify(where) : "";
    if (key === following.key) return;
    const was = following;
    let end: (() => void) | undefined = () => {};
    following = {
      key,
      stop: () => {
        end?.();
        end = undefined;
      },
    };
    if (key === "") return was.stop();
    void places.says().then((said) => {
      const of = { _tag: "signin", where: { ...where, ...said } };
      if (end) end = channel.watch({ of }, (e) => hear(e, where));
      // Only now, so that the line needn't close in between.
      was.stop();
    });
  };
  let next: ReturnType<typeof setTimeout> | undefined;
  /** Whether one is to end yet, which its next life here knows too; looked at again while it is so. */
  const goes = (going: boolean) => {
    if (going !== why.going) void b.storage.session.set({ signInsGoing: going }).catch(() => {});
    why.going = going;
    clearTimeout(next);
    next = going ? setTimeout(() => void lookAgain(), LOOK_MS) : undefined;
    follow();
  };
  /** How often one may have begun. */
  let began = 0;
  const lookAgain = async () => {
    if (!on().length) return goes(false);
    const before = began;
    const a = await channel.call("find", {
      of: { _tag: "task", where: { state: ["queued", "active"] } },
      page: { limit: 1 },
    });
    // Counted before the last began, it says nothing of that one.
    if (before !== began) return;
    // With no answer it is as it was, and looked at again once Arroxy is there.
    goes("ok" in a ? isObj(a.ok) && Number(a.ok["total"]) > 0 : why.going);
  };
  /** One was going on as Arroxy went missing, so they are counted again once it is back. */
  let wasGoing = false;
  channel.onStanding((s) => {
    if (s.is === "missing") {
      wasGoing ||= why.going;
      goes(false);
    }
    if (s.is !== "ready") return;
    void ready.then(async () => {
      settleAll();
      if (why.going || wasGoing) void lookAgain();
      wasGoing = false;
      // It can't tell that Arroxy's are its own: once Arroxy hears so, all begins anew.
      if (!(await places.isSure) && all.length) void told(whereOf(all));
    });
  });
  // Nothing else may open the line to a closed Arroxy for a Stop.
  const alarm = alarms.of("signInsStop", () => void ready.then(settleAll));
  void ready.then(async () => {
    settleAll();
    if (!on().length) return;
    const { signInsGoing } = await b.storage.session.get("signInsGoing").catch((): Obj => ({}));
    // Nothing is known of them yet as the browser starts.
    if (signInsGoing !== false) await lookAgain();
  });
  /** Stops each whose permission the person took back, one that a press is turning on too. */
  const stopUnallowed = async () => {
    const those = [...on().map((s) => [s.site, s.domains] as const), ...taking];
    for (const [site, domains] of those)
      // With no answer it is asked again at the next start, and before anything is sent.
      if ((await allowed(domains)) === false) void off(site);
  };
  b.permissions.onRemoved.addListener(() => void ready.then(stopUnallowed));
  // The browser may have been told while nothing here heard it.
  void ready.then(stopUnallowed);

  /** A Stop came after the press. */
  const OVER: No = { no: "not_held" };
  /** Turns on the site `of`, in its turn; `stopped`: how often it had been stopped as the person pressed. */
  const turnOn = async (
    of: About,
    t: Tab | undefined,
    stopped: number | undefined,
  ): Promise<No | undefined> => {
    const { site, domains } = of;
    if (!isRead || !(await places.isSure)) return NOT_SAVED;
    if (t?.incognito === true) return { no: "private_sign_in" };
    if (!(await allowed(domains))) return { no: "not_allowed" };
    const store = t && places.storeOf(t);
    if (store === undefined) return { no: "tab_gone" };
    const cookies = await cookiesOf(domains, store);
    if (!cookies.length) return { no: "not_signed_in" };
    const place = await places.named(store);
    if (place === undefined) return NOT_SAVED;
    const said = await places.says();
    if (stops.get(site) !== stopped) return OVER;
    // Until Arroxy says that it keeps it, it is one to take back, wherever from.
    const was = at(site);
    const noted: Kept = {
      ...of,
      store,
      is: "stopping",
      places: [...new Set([...(was?.places ?? []), place])],
    };
    if (!(await note(site, noted))) {
      if (at(site) === noted) await note(site, was);
      return NOT_SAVED;
    }
    if (at(site) !== noted) return OVER;
    const still = () => at(site) === noted;
    const no = await push(site, place, said, cookies, { pressed: true }, still);
    if (no?.no === "not_held") await stateOf(site, place);
    // Two browsers went by its name until now: the press is for the new one.
    if ((await places.named(store)) !== place) return turnOn(of, t, stopped);
    // Taken back meanwhile, it is stopped as it stands.
    const isAllowed = await allowed(domains);
    if (at(site) !== noted) return OVER;
    if (no) {
      // It never got there: all is as it was.
      if (no.no !== "lost") await note(site, was);
      return no;
    }
    if (!isAllowed) return { no: "not_allowed" };
    states.set(site, "kept");
    if (!(await note(site, { ...noted, is: "on", places: [place] }))) {
      await note(site, noted);
      return NOT_SAVED;
    }
    void lookAgain();
    return undefined;
  };

  return {
    ready,
    /** `shown`: a window shows the sites.  `going`: a download of ours goes on, so the core may ask for a sign-in until all have ended. */
    follow: (shown: boolean, going: boolean) => {
      why.shown = shown;
      if (going && !why.going && on().length) goes(true);
      else follow();
    },
    /** Arroxy has answered what may have begun a download of ours. */
    begun: () => {
      began++;
      void ready.then(() => (on().length ? goes(true) : undefined));
    },
    list: (): ReadonlyArray<SignedIn> =>
      all.map(({ site, domains, unsure, is }) => {
        // One that a press turns on isn't stopping, though it would be if that broke off.
        const state = is === "stopping" && !taking.has(site) ? is : states.get(site);
        return {
          site,
          domains,
          ...(unsure === true ? { unsure } : {}),
          ...(state === undefined ? {} : { state }),
        };
      }),
    about: look,
    /** Turns a site on with the sign-in of the container `tab` is in, once the browser said yes. */
    use: async (of: About, tab: number | undefined): Promise<No | undefined> => {
      const { site } = of;
      // Before all else: a Stop from now on is the person's later word.
      const stopped = stops.get(site);
      const t = tab === undefined ? undefined : await b.tabs.get(tab).catch(() => undefined);
      const no = await inTurn(site, async () => {
        await ready;
        taking.set(site, of.domains);
        const no = await turnOn(of, t, stopped).finally(() => taking.delete(site));
        if (no) await giveBack(of.domains.flatMap(originsOf));
        return no;
      });
      if (at(site)?.is === "stopping") await settle(site);
      changed();
      return no;
    },
    /** Sends a site's sign-in once more, as the person asks. */
    again: async (site: string): Promise<No | undefined> => {
      const no = await send(site, true);
      changed();
      return no;
    },
    /** Gives back what the browser allowed for a press that came to nothing. */
    unneeded: (domains: ReadonlyArray<string>) => giveBack(domains.flatMap(originsOf)),
    /** Whether the browser couldn't read the list, so that it may lack some Arroxy has from here. */
    isUnread: () => !isRead,
    off,
  };
};
export type SignIns = ReturnType<typeof makeSignIns>;
