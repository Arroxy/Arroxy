import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { answerOf, linkHostMissing, type NameAnswer, type Unresolved } from "../src/hostNames.ts";

// A look-up that fails as c-ares does, with its error code.
const failsWith = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));

it.effect(
  "only the name servers' no such name is missing; a name without addresses exists, and no answer stays unknown",
  () =>
    Effect.promise(async () => {
      expect(await answerOf(() => Promise.resolve(["192.0.2.1"]))("a.test")).toBe("found");
      expect(await answerOf(failsWith("ENOTFOUND"))("a.test")).toBe("missing");
      expect(await answerOf(failsWith("ENODATA"))("a.test")).toBe("found");
      // Offline, or no name server answering in time.
      expect(await answerOf(failsWith("ECONNREFUSED"))("a.test")).toBe("no_answer");
      expect(await answerOf(failsWith("ETIMEOUT"))("a.test")).toBe("no_answer");
    }),
);

const direct = (link: string, named?: string): Unresolved => ({
  link,
  direct: true,
  ...(named === undefined ? {} : { named }),
});

// Each row: the report, what the name servers say of the link's host and of
// a name that exists, whether the host is missing, and the names asked.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "they say no such name and resolve one that exists",
    direct("https://gone.test/v"),
    "missing",
    "found",
    true,
    2,
  ],
  [
    "the tool names the host in its own case, with the root's dot",
    direct("https://gone.test/v", "Gone.TEST."),
    "missing",
    "found",
    true,
    2,
  ],
  // A captive portal says no such name of every name until its login.
  [
    "they say no such name of a name that exists too",
    direct("https://gone.test/v"),
    "missing",
    "missing",
    false,
    2,
  ],
  [
    "they don't answer the second ask",
    direct("https://gone.test/v"),
    "missing",
    "no_answer",
    false,
    2,
  ],
  ["they resolve it", direct("https://gone.test/v"), "found", "found", false, 1],
  // Offline.
  ["they don't answer", direct("https://gone.test/v"), "no_answer", "found", false, 1],
  // A proxy resolves names itself.
  [
    "the step went through a proxy",
    { link: "https://gone.test/v", direct: false },
    "missing",
    "found",
    false,
    0,
  ],
  [
    "the name that didn't resolve is another host's",
    direct("https://gone.test/v", "cdn.gone.test"),
    "missing",
    "found",
    false,
    0,
  ],
  // Names only the system resolver may know.
  [
    "it has no dot, which search domains complete",
    direct("http://nas/v"),
    "missing",
    "found",
    false,
    0,
  ],
  ["it is mDNS's", direct("http://printer.local/v"), "missing", "found", false, 0],
  ["it is a home network's", direct("http://nas.home.arpa/v"), "missing", "found", false, 0],
  ["it is a router's own", direct("http://media.lan/v"), "missing", "found", false, 0],
  ["it is an address", direct("http://192.0.2.7/v"), "missing", "found", false, 0],
  ["there is no link", { direct: true }, "missing", "found", false, 0],
] as const)(
  "a link's host is missing only as the name servers say: %s",
  ([, unresolved, own, control, missing, asks]) =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const ask = (name: string): Promise<NameAnswer> => {
        asked.push(name);
        return Promise.resolve(name === "github.com" ? control : own);
      };
      expect(yield* linkHostMissing(unresolved, ask)).toBe(missing);
      expect(asked).toHaveLength(asks);
      if (asks > 0) expect(asked[0]).toBe("gone.test");
    }),
);
