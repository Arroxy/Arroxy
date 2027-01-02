// What the system hands the app to open: a magnet link clicked in a browser,
// a torrent file opened in a file manager.  Windows and Linux name it on the
// command line of a start, which a running app gets from the start that ends
// for it; macOS tells the app.  Only these two kinds are taken, whatever else
// stands there, and each only reaches the window's page, which asks the person
// before anything is downloaded: any web page can have a link opened.
// Plain Node, so tests run it without Electron.

import { constants } from "node:fs";
import { open } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { FromOutside, Handed } from "@arroxy/client/bridge";

// A message to the core holds 8 MB, and a file grows by a third on its way.
const MOST_BYTES = 5_500_000;
// How many wait for the person at once: a page that has links opened again and again gets no further.
const MOST = 50;
// How long a file has to be read, in ms: a drive that is gone may never answer.
const READS_IN = 10_000;

const isMagnet = (text: string) => /^magnet:\?/i.test(text);
const isTorrentFile = (text: string) => !text.startsWith("-") && /\.torrent$/i.test(text);

/** Whether a word of a command line is a thing to open. */
export const isGiven = (word: string): boolean => isMagnet(word) || isTorrentFile(word);

// A file manager may name a file by its address.
const pathOf = (word: string, cwd: string): string | undefined => {
  if (!/^file:/i.test(word)) return path.resolve(cwd, word);
  try {
    return fileURLToPath(word);
  } catch {
    return undefined; // on another computer, or no address
  }
};
/**
 * The things to open among a command line's words, its files from `cwd`;
 * `valued`: the switches whose next word is theirs.
 */
export const givenIn = (
  words: ReadonlyArray<string>,
  cwd: string,
  valued: ReadonlyArray<string> = [],
): ReadonlyArray<string> =>
  words.flatMap((w, i) =>
    !isGiven(w) || valued.includes(words[i - 1] ?? "")
      ? []
      : ((isMagnet(w) ? w : pathOf(w, cwd)) ?? []),
  );

/**
 * A command line's words by whose they are: the app's `own` switches, which end
 * at a `--` or at the first thing to open, and `all` that counts, which may name
 * such things: those before a `--`, or with none there the one word right after
 * it, as Windows hands over a link (opener.ts).  More after that is what a link
 * with a quote in it brought.
 */
export const wordsOf = (argv: ReadonlyArray<string>, valued: ReadonlyArray<string> = []) => {
  const end = argv.indexOf("--");
  const before = end < 0 ? argv : argv.slice(0, end);
  const first = before.findIndex((w, i) => isGiven(w) && !valued.includes(before[i - 1] ?? ""));
  return first < 0
    ? { own: before, all: end < 0 ? argv : argv.slice(0, end + 2) }
    : { own: before.slice(0, first), all: before };
};

const readAt = async (at: string, name: string): Promise<FromOutside> => {
  // Without waiting for whoever would write to it, where it is a pipe.
  const file = await open(at, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const s = await file.stat();
    if (!s.isFile()) return { _tag: "file", name, why: "unread" };
    if (s.size > MOST_BYTES) return { _tag: "file", name, why: "too_big" };
    const bytes = new Uint8Array(s.size);
    const { bytesRead } = await file.read(bytes, 0, s.size, 0);
    return { _tag: "file", name, bytes: bytes.subarray(0, bytesRead) };
  } finally {
    await file.close();
  }
};
const fileAt = (at: string, within: number): Promise<FromOutside> => {
  const name = path.basename(at);
  const unread: FromOutside = { _tag: "file", name, why: "unread" };
  return new Promise((done) => {
    const late = setTimeout(() => done(unread), within);
    void readAt(at, name)
      .catch(() => unread)
      .then((f) => {
        clearTimeout(late);
        done(f);
      });
  });
};

/**
 * Hands the window's page what was given, in order.  Each is kept until the
 * page says the person was asked about it (`done`), and handed over again to
 * a page that loads anew: `load` is the page loading or its process ending,
 * `listen` that page starting to listen.
 */
export const outside = (offer: (given: Handed) => void, readsIn = READS_IN) => {
  let heard = false;
  let n = 0;
  // Whether more came than may wait, which the page hears once it listens.
  let past = false;
  // Said once, until the person was asked about one.
  let saidPast = false;
  // By what was given, in order; no `given` while a file is read.
  const kept = new Map<string, { readonly id: string; given?: FromOutside; told: boolean }>();
  const hand = () => {
    if (!heard) return;
    for (const k of kept.values()) {
      // Those after one that is still read wait for it.
      if (k.given === undefined) break;
      if (k.told) continue;
      k.told = true;
      offer({ id: k.id, given: k.given });
    }
    if (past && !saidPast) {
      offer({ id: "", given: { _tag: "too_many" } });
      saidPast = true;
    }
    past = false;
  };
  return {
    /** Takes things as `givenIn` gives them, but those that wait already and those past the most; whether any was new. */
    take: (things: ReadonlyArray<string>): boolean => {
      let some = false;
      for (const t of things) {
        if (kept.has(t)) continue;
        if (kept.size >= MOST) {
          past = true;
          break;
        }
        some = true;
        const one: { readonly id: string; given?: FromOutside; told: boolean } = {
          id: String(++n),
          told: false,
        };
        kept.set(t, one);
        if (isMagnet(t)) one.given = { _tag: "link", link: t };
        else
          void fileAt(t, readsIn).then((f) => {
            one.given = f;
            hand();
          });
      }
      hand();
      return some;
    },
    done: (id: unknown) => {
      for (const [t, k] of kept)
        if (k.id === id) {
          kept.delete(t);
          saidPast = false;
        }
    },
    load: () => {
      heard = false;
      for (const k of kept.values()) k.told = false;
    },
    listen: () => {
      heard = true;
      // What was told while nobody on the page listened; it knows those it has.
      for (const k of kept.values()) k.told = false;
      hand();
    },
  };
};
