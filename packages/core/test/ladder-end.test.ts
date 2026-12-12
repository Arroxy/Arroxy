import { expect, it } from "vitest";
import { endOf, type Tried } from "../src/sites.ts";

// How a ladder nobody won ends (`endOf`), one row per answer and per
// state of the site's sign-in, from the turns of the step's identity.
const turn = (answer: Tried["answer"], identity: Tried["identity"] = "anonymous"): Tried => ({
  engine: "gallery-dl",
  identity,
  answer,
});
// The task's own probe, at a site whose sign-in is on and never tried for
// the item; `entry`, an entry's probe or a task a list added.
const on = { signIn: "on", switched: false, own: true } as const;
const entry = { ...on, own: false } as const;
it.each([
  [
    "no downloader reads the link",
    [turn("no_reader"), turn("no_reader")],
    on,
    { _tag: "unsupported_link" },
  ],
  [
    "an allowance spent, beside a refusal",
    [turn("allowance"), turn("refused")],
    on,
    { _tag: "allowance" },
  ],
  [
    "a refusal signed out",
    [turn("no_reader"), turn("refused")],
    on,
    { _tag: "sign_in", why: "unknown" },
  ],
  ["a connection turned away", [turn("turned_away")], on, { _tag: "sign_in", why: "connection" }],
  [
    "a challenge to the client",
    [turn("nothing"), turn("bot_check")],
    on,
    { _tag: "sign_in", why: "connection" },
  ],
  ["nothing found", [turn("nothing")], on, { _tag: "sign_in", why: "unknown" }],
  ["a page not read", [turn("unreadable")], on, { _tag: "sign_in", why: "unknown" }],
  ["the site's age wall", [turn("age")], on, { _tag: "sign_in", why: "age" }],
  [
    "a private item read as gone by every downloader that read it",
    [turn("gone"), turn("no_reader"), turn("gone")],
    on,
    { _tag: "sign_in", why: "unknown", orGone: true },
  ],
  [
    "gone to one, refused by another",
    [turn("gone"), turn("refused")],
    on,
    { _tag: "sign_in", why: "unknown" },
  ],
  ["a probe's ceiling alone", [turn("too_slow"), turn("no_reader")], on, { _tag: "backoff" }],
  [
    "a page not read and a ceiling, signed in",
    [turn("unreadable", "signed_in"), turn("too_slow", "signed_in")],
    on,
    { _tag: "failed", on: "not_read" },
  ],
  [
    "gone to one, not read by another",
    [turn("gone"), turn("unreadable")],
    on,
    { _tag: "sign_in", why: "unknown" },
  ],
  ["an entry's page not read", [turn("unreadable")], entry, { _tag: "failed", on: "not_read" }],
  ["an entry's nothing found", [turn("nothing")], entry, { _tag: "failed", on: "not_read" }],
  [
    "an entry's nothing found at a site whose sign-in is Off",
    [turn("nothing")],
    { ...entry, signIn: "off" },
    { _tag: "failed", on: "not_read" },
  ],
  ["an entry refused", [turn("refused")], entry, { _tag: "sign_in", why: "unknown" }],
  ["an entry's age wall", [turn("age")], entry, { _tag: "sign_in", why: "age" }],
  [
    "a refusal at a site whose sign-in is Off",
    [turn("refused")],
    { ...on, signIn: "off" },
    { _tag: "failed", on: "off" },
  ],
  [
    "nothing found at a site whose sign-in is Off",
    [turn("nothing")],
    { ...on, signIn: "off" },
    { _tag: "failed", on: "off" },
  ],
  [
    "a refusal at a site that takes no sign-in",
    [turn("refused")],
    { ...on, signIn: "none" },
    { _tag: "failed", on: "not_read" },
  ],
  [
    "gone at a site that takes no sign-in",
    [turn("gone")],
    { ...on, signIn: "none" },
    { _tag: "gone" },
  ],
  ["a refusal signed in", [turn("refused", "signed_in")], on, { _tag: "failed", on: "refusal" }],
  ["a wall signed in", [turn("members", "signed_in")], on, { _tag: "failed", on: "refusal" }],
  [
    "nothing found signed in",
    [turn("nothing", "signed_in")],
    on,
    { _tag: "failed", on: "not_read" },
  ],
  ["gone signed in", [turn("gone", "signed_in")], on, { _tag: "gone" }],
  [
    "a refusal back signed out after the sign-in",
    [turn("refused")],
    { ...on, switched: true },
    { _tag: "failed", on: "refusal" },
  ],
  [
    "signed in, the turns signed out left out",
    [turn("refused"), turn("no_reader", "signed_in")],
    on,
    { _tag: "unsupported_link" },
  ],
] as const)("a ladder nobody won ends for %s", (_, trail, site, expected) => {
  expect(endOf(trail, site)).toEqual(expected);
});
