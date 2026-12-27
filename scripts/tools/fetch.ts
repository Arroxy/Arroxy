// Fetching the files a tools build is made of, from servers each of which fails
// now and then: one that doesn't answer once must not cost the build's hour.
import * as net from "node:net";
import { mirrored } from "./mirror.ts";

// Node gives each of a server's addresses 250 ms to connect, then goes on to
// the next; on a machine without IPv6, a slower server would never be reached.
// All of them share the 10 s fetch gives a connection, so each gets a part.
net.setDefaultAutoSelectFamilyAttemptTimeout(2_500);

// Hosts that serve another's files at the same paths, for when it doesn't
// answer: only for a file whose pinned hash is checked, never for one whose
// hash is still to be pinned.
const elsewhere: Readonly<Record<string, string>> = {
  "https://ftp.gnu.org/": "https://mirrors.kernel.org/",
};

// Whether an answer may be another one a moment later: any other refusal, such
// as a file the server doesn't have, is its last word.
const passing = (status: number) => status >= 500 || status === 408 || status === 429;

/**
 * What `read` makes of the answer to `url`, from CI's `mirror` where there is
 * one.  A server that can't be reached, breaks off or says it is busy is asked
 * again, and with `pinned` a host known to serve the same files after it,
 * `rounds` times in all, `pause` ms times the round apart; then its own failure is thrown.  Any
 * other refusal is thrown at once.
 */
export const fetched = async <T>(
  url: string,
  read: (answer: Response) => Promise<T>,
  o: {
    readonly mirror?: string | undefined;
    readonly pinned: boolean; // whether the caller checks what comes against a pinned hash
    readonly headers?: Readonly<Record<string, string>>;
    readonly rounds?: number;
    readonly pause?: number;
  },
): Promise<T> => {
  const { rounds = 3, pause = 15_000 } = o;
  const other = o.pinned
    ? Object.entries(elsewhere).find(([host]) => url.startsWith(host))
    : undefined;
  const urls = [url, ...(other === undefined ? [] : [url.replace(other[0], other[1])])];
  for (let round = 1; ; round++) {
    let failed: Error | undefined;
    for (const from of urls) {
      try {
        const answer = await fetch(mirrored(o.mirror, from), {
          redirect: "follow",
          ...(o.headers === undefined ? {} : { headers: o.headers }),
        });
        if (answer.ok) return await read(answer);
        await answer.body?.cancel();
        failed ??= new Error(`${url}: HTTP ${answer.status}`);
        if (from === url && !passing(answer.status)) throw failed;
      } catch (e) {
        if (e === failed) throw e;
        failed ??= new Error(`${url}: ${reasonOf(e)}`, { cause: e });
      }
    }
    if (round >= rounds) throw failed!;
    console.log(`  ${failed!.message}; trying again`);
    await new Promise((resolve) => setTimeout(resolve, pause * round));
  }
};

// Node says only "fetch failed", and why in the cause.
const reasonOf = (e: unknown): string => {
  const { message, cause } = e as {
    readonly message?: string;
    readonly cause?: { readonly code?: string };
  };
  return cause?.code === undefined ? (message ?? String(e)) : `${message} (${cause.code})`;
};
