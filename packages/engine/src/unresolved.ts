// A host name a downloader couldn't resolve, as its error text says it:
// Python's urllib3 2 (`Failed to resolve '<host>'`) and curl, which yt-dlp
// impersonates browsers through (`Could not resolve host: <host>`), name
// the host; the OS's own words, macOS's, Windows', glibc's and musl's, may
// come without one.  The same for a host that doesn't exist and for a
// computer whose network is away: only the name servers tell them apart.

import type { DownloaderClass } from "./values.ts";

/** Any wording of an unresolved name, to match an error line by. */
export const unresolvedWords =
  /Failed to resolve '([^']+)'|Could not resolve host: ([^\s'")]+)|nodename nor servname provided|Name or service not known|getaddrinfo failed|Temporary failure in name resolution|Name does not resolve/i;

/** The class of an error text that says a name didn't resolve, with its host when it names one. */
export const unresolvedIn = (
  text: string,
): (DownloaderClass & { readonly _tag: "backoff" }) | undefined => {
  const m = unresolvedWords.exec(text);
  if (m === null) return undefined;
  const host = m[1] ?? m[2];
  return {
    _tag: "backoff",
    noAnswer: true,
    unresolved: host === undefined ? {} : { host },
  };
};
