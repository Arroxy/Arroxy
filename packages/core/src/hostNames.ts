// Whether a link's host doesn't exist, after a downloader couldn't resolve
// its name.  The tool can't tell that from a computer whose network is
// away: macOS and Windows give the same resolver error for both, and the
// system resolver serves names it has cached while offline.  So the name
// servers this computer uses are asked directly, through c-ares
// (`dns.Resolver`), whose `ENOTFOUND` means a server answered "no such
// name" (NXDOMAIN), never that none answered (`ECONNREFUSED`, `ETIMEOUT`).
// A name is missing only when they say so of it and, asked a second time,
// resolve a name that exists (`CONTROL`): a captive portal that answers "no
// such name" for every name until its login, or a computer offline, leaves
// the name unknown, never missing.  A name server that answers "no data"
// for every name it lacks, as some do, leaves it unknown too.
//
// The name servers don't know every name the system resolver does: a
// single-label name its search domains complete, mDNS's `.local`, a home
// network's own names and `/etc/hosts`.  Those, and IP addresses, are never
// asked.  A VPN's split DNS can't be seen from here, so a name only its
// servers know, asked while it is down, reads as missing; Retry is there.

import * as net from "node:net";
import { Resolver } from "node:dns/promises";
import { Effect } from "effect";

/** What this computer's name servers say of a name. */
export type NameAnswer = "found" | "missing" | "no_answer";
/** Asks the name servers about one name; never fails. */
export type AskName = (name: string) => Promise<NameAnswer>;

// A name that exists wherever Arroxy runs: where its releases are.
const CONTROL = "github.com";

// Names only this computer or its network resolves (RFC 6762's appendix G,
// RFC 8375, `.internal`).
const LOCAL_ONLY =
  /\.(?:local|localhost|home\.arpa|internal|intranet|private|corp|home|lan|localdomain)$/;

/**
 * What the name servers say of `name`, given a look-up of its IPv4
 * addresses: found when they gave some or said the name has none of that
 * kind (`ENODATA`, a name that exists), missing on "no such name"
 * (`ENOTFOUND`), and no answer for anything else.
 */
export const answerOf =
  (resolve4: (name: string) => Promise<ReadonlyArray<string>>): AskName =>
  (name) =>
    resolve4(name).then(
      () => "found",
      (e: unknown) => {
        const code = (e as { readonly code?: unknown } | null)?.code;
        return code === "ENOTFOUND" ? "missing" : code === "ENODATA" ? "found" : "no_answer";
      },
    );

/** This computer's name servers, each try waiting at most 3 seconds, twice. */
export const askName: AskName = (name) =>
  answerOf((n) => new Resolver({ timeout: 3000, maxTimeout: 3000, tries: 2 }).resolve4(n))(name);

// A host as a name server knows it: lower case, without the root's dot.
const hostName = (host: string): string => host.replace(/\.$/, "").toLowerCase();

/** A downloader's report that a name didn't resolve, on the step that ran `link`. */
export type Unresolved = {
  readonly link?: string;
  /** The name the tool said it couldn't resolve, when it said. */
  readonly named?: string;
  /** Whether the step went on the direct route: a proxy resolves names itself. */
  readonly direct: boolean;
};

/**
 * Whether the link's own host doesn't exist: the step went direct, the
 * name that didn't resolve is the link's host (not one the site sent the
 * tool to), the name servers can know it, and they say no such name while
 * resolving `CONTROL`.
 */
export const linkHostMissing = (
  { link, named, direct }: Unresolved,
  ask: AskName = askName,
): Effect.Effect<boolean> => {
  let own: string;
  try {
    own = hostName(new URL(link ?? "").hostname);
  } catch {
    return Effect.succeed(false);
  }
  if (
    !direct ||
    (named !== undefined && hostName(named) !== own) ||
    !own.includes(".") ||
    LOCAL_ONLY.test(own) ||
    net.isIP(own.replace(/^\[|\]$/g, "")) !== 0
  )
    return Effect.succeed(false);
  return Effect.promise(
    async () => (await ask(own)) === "missing" && (await ask(CONTROL)) === "found",
  );
};
