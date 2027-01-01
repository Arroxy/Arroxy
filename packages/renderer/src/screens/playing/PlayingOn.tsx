// What plays goes on while the person looks elsewhere: a video floats over the
// page, or its sound alone goes on in a bar at the foot, until they close it.
// Here too is what starts a file from a play button anywhere, and what starts the
// next part of a list once one is played to its end.
import { useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { escapeIsFree } from "@/components/pane";
import { ScreenBar } from "@/components/page";
import { useCommand } from "@/commands/dispatch";
import { useText } from "@/i18n";
import { shared } from "@/lib/shared";
import { type LibraryItem, type Result, useItems, useRead, useStoreNow } from "@/store";
import { useOpenFile } from "@/screens/transcripts/room/useOpenFile";
import {
  type Playing,
  startPlaying,
  takesFocus,
  stopPlaying,
  usePlayingNow,
} from "@/screens/transcripts/room/playing";
import { PlayedCtx, usePlayed, usePlayer } from "@/screens/transcripts/room/room";
import {
  fillsPage,
  type Place,
  putStands,
  standsNow,
  useStands,
} from "@/screens/transcripts/room/places";
import { useLines } from "@/screens/transcripts/room/FilePlayer";
import { Floating, SoundBar, Video } from "@/screens/transcripts/room/Video";
import { keyOf } from "@/view/itemKey";
import { firstFileOf, place } from "@/view/libraryEntries";
import { itemPaneShows, LandedCtx, ScreenCtx, useGo, useItemPane } from "@/view/nav";
import { type Asked, asked, playNext } from "./ask";
import { Beside } from "./Beside";
import { NoteKey } from "./Notes";

/** How long the next video waits once one ends, so that the person can stop it. */
const WAIT_MS = 5000;
const MOST = 50;
/** Where what left its details stands, once they are closed. */
type Left = "float" | "sound";
const KEY = "arroxy.playing.place";
const standsAt = shared<Left>(
  (() => {
    try {
      return localStorage.getItem(KEY) === "sound" ? "sound" : "float";
    } catch {
      return "float";
    }
  })(),
);
const putLeft = (to: Left) => {
  standsAt.set(to);
  try {
    localStorage.setItem(KEY, to);
  } catch {
    // For this window alone.
  }
};

/** Over the page's foot; `narrow`: the sound bar alone, as a phone has no room to float one. */
export function PlayingOn({ narrow }: { narrow: boolean }) {
  const { playing, alone } = usePlayingNow();
  const ask = asked.use();
  return (
    <>
      {ask === undefined ? null : ask.item === undefined ? (
        <FindsPart key={`list ${keyOf(ask.list!)}`} ask={ask} />
      ) : (
        <Starts key={keyOf(ask.item)} ask={ask} item={ask.item} />
      )}
      {playing === undefined ? null : <Follows key={playing.name} playing={playing} />}
      {playing?.list === undefined ? null : (
        <Beside key={`beside ${playing.name}`} playing={playing} list={playing.list} />
      )}
      {playing === undefined ? null : <NoteKey key={`note ${playing.name}`} playing={playing} />}
      {playing === undefined || !alone ? null : <Alone playing={playing} narrow={narrow} />}
    </>
  );
}

function Alone({ playing, narrow }: { playing: Playing; narrow: boolean }) {
  const go = useGo();
  const pane = useItemPane();
  const wanted = standsAt.use();
  const { player, file } = playing;
  const { pictured, stage } = usePlayer(player, player.state);
  const lines = useLines(file);
  useEffect(() => player.goBy(lines), [player, lines]);
  const stands = useStands(narrow);
  // Its details are open, and leave it to where the person put it.
  const open = useContext(ScreenCtx) === "library" && pane.shown === keyOf(file.item);
  const at =
    narrow || !pictured || stage === "cant" ? "sound" : open && stands !== "side" ? stands : wanted;
  // No details show it, so the focus stays where the person is.
  useEffect(() => {
    if (at !== "large") takesFocus.set(undefined);
  }, [at]);
  const put = (to: Place) => {
    if (to === "side" || to === "large") {
      takesFocus.set(playing.name);
      putStands(to);
      if (open) return;
      go("library");
      return pane.show(keyOf(file.item));
    }
    putLeft(to);
    // With its details closed it stands out of them anyway, and they get it back as they open.
    if (open || (standsNow() !== "side" && standsNow() !== "large")) putStands(to);
  };
  const played = useMemo(
    () => ({
      file,
      player,
      lines,
      keyless: true,
      stand: { at, put },
      alone: { place: at, put, show: () => put("side"), stop: stopPlaying },
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `put` only lead elsewhere
    [playing, at, open, lines],
  );
  return (
    <PlayedCtx.Provider value={played}>
      {at === "large" ? <Large /> : at === "float" ? <Floating /> : <SoundBar narrow={narrow} />}
    </PlayedCtx.Provider>
  );
}

/** The picture over the whole page, beside the sidebar: what lies under it waits as it was. */
function Large() {
  const x = useText();
  const { file, stand } = usePlayed();
  const back = () => stand?.put("side");
  useCommand("player.small", back, {
    enabled: () => document.fullscreenElement === null && escapeIsFree(),
  });
  useLayoutEffect(() => {
    fillsPage.set(true);
    return () => fillsPage.set(false);
  }, []);
  return (
    <div data-ground="panel" className="absolute inset-0 z-20 flex flex-col bg-background">
      <ScreenBar title={file.title} under={{ name: x.t("nav.library"), go: back }} />
      <Video className="min-h-0 w-full flex-1" />
    </div>
  );
}

/** Which part of a list to play. */
function FindsPart({ ask }: { ask: Asked }) {
  const list = ask.list!;
  const now = useStoreNow();
  const on = useRead<LibraryItem>({ _tag: "item", where: { goOn: true, list: [list] } }, "", 1);
  const part = on.records?.[0];
  const read = on.records !== undefined && on.records !== null;
  useEffect(() => {
    if (!read) return;
    if (part !== undefined)
      return asked.set({ ...ask, item: { site: part.ref.site, id: part.ref.id } });
    asked.set(undefined);
    now().toast({ key: "playing.nothing" });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once it is known
  }, [read]);
  return null;
}

/** Plays a thing's best file. */
function Starts({ ask, item }: { ask: Asked; item: NonNullable<Asked["item"]> }) {
  const now = useStoreNow();
  const pane = useItemPane();
  const go = useGo();
  const here = useContext(LandedCtx).at.list;
  const { items, read } = useItems([item]);
  const it = items[0];
  const { records } = useRead<Result>({ _tag: "result", where: { item: [item] } }, "", MOST);
  const which =
    it && records
      ? firstFileOf(
          it,
          records.filter((r) => r.state !== "deleted"),
        )
      : undefined;
  const file = useOpenFile(which === undefined ? {} : { item, ...which });
  const gone = (read && it === undefined) || (!!it && !!records && which === undefined);
  useEffect(() => {
    if (which !== undefined && file === undefined) return;
    if (!gone && !file) return;
    asked.set(undefined);
    if (ask.opens && ask.list && (here === undefined || keyOf(here) !== keyOf(ask.list))) {
      // On the way back, the focus is on the list again.
      place.opened = keyOf(ask.list);
      go("library", { list: ask.list });
    }
    // What the window has no player for shows its details, which say what opens it.
    if (ask.shows) pane.show(keyOf(item));
    if (!file?.plays) return;
    const { name } = startPlaying(now, file, ask.list);
    if (ask.shows && ask.focuses) takesFocus.set(name);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once it is known
  }, [file, gone]);
  return null;
}

/** Once a part of a list is played to its end, the next: a song at once, a video after a moment in which it can be stopped. */
function Follows({ playing }: { playing: Playing }) {
  const { player, list } = playing;
  const held = playing.held.use();
  const ended = usePlayer(player, player.state).ended && !held;
  const [kept, setKept] = useState(false);
  useEffect(() => {
    if (!ended || list === undefined) return setKept(false);
    let live = true;
    void playing.whenKept().then(() => live && setKept(true));
    return () => {
      live = false;
    };
  }, [ended, list, playing]);
  return kept ? <Next playing={playing} list={list!} /> : null;
}
function Next({ playing, list }: { playing: Playing; list: NonNullable<Asked["list"]> }) {
  const { records } = useRead<LibraryItem>(
    { _tag: "item", where: { goOn: true, list: [list] } },
    playing.name,
    1,
  );
  // After its last part the list isn't begun again.
  const next = records?.[0]?.goOn?.first ? undefined : records?.[0];
  const key = next && keyOf(next.ref);
  useEffect(() => {
    if (next === undefined || key === keyOf(playing.file.item)) return;
    // The details of the one that ended give way to the next one's.
    // By itself it leaves the focus where the person is.
    const start = (focuses: boolean) =>
      playNext(list, next.ref, itemPaneShows(keyOf(playing.file.item)), focuses);
    if (!playing.player.state().pictured) return start(false);
    const waits = setTimeout(() => start(false), WAIT_MS);
    const stop = () => {
      clearTimeout(waits);
      playing.upNext.set(undefined);
    };
    playing.upNext.set({
      title: next.message,
      start: () => {
        stop();
        start(true);
      },
      stop,
    });
    return stop;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- by which it is
  }, [key]);
  return null;
}
