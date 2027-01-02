// The addresses a person keeps torrents away from, as the program reads them: it
// passes over a line it can't read and says nothing, so none is stored.

import { BlockList, isIP, isIPv6 } from "node:net";

const familyOf = (address: string) => (isIPv6(address) ? "ipv6" : "ipv4");

/** Whether `text` is an address, a block (`203.0.113.0/24`) or a range (`203.0.113.1-203.0.113.9`). */
export const isBlock = (text: string): boolean => {
  const [first = "", last] = text.split("-");
  if (last !== undefined) {
    if (isIP(first) === 0 || isIP(first) !== isIP(last)) return false;
    try {
      // Throws where the last comes before the first.
      new BlockList().addRange(first, last, familyOf(first));
      return true;
    } catch {
      return false;
    }
  }
  const [address = "", bits] = text.split("/");
  const most = { 0: -1, 4: 32, 6: 128 }[isIP(address)]!;
  return most > 0 && (bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) <= most));
};
