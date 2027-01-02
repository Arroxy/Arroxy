// What the browsers' setting says of the extension, on computers made up of
// the folders each browser keeps.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { browsersHere, type PlaceFacts } from "@arroxy/os/browsers";
import { flatpakOf } from "@arroxy/os/flatpak";
import type { Install } from "@arroxy/os/installKind";
import { extensionOffer, lookForBrowsers } from "../src/extensionOffer.ts";

const pages = { firefox: "https://fx.example", chrome: "https://cr.example" };
const listings = {
  firefox: { page: pages.firefox, id: "a@b.c" },
  chrome: { page: pages.chrome, id: "abc" },
  // Google's page, as Edge takes it from there.
  edge: { page: pages.chrome, id: "abc" },
};
const both = () => ["firefox", "chrome", "edge"] as const;
const mac: Install = { kind: "mac_app", homebrew: false };
const tarball: Install = { kind: "tarball", file: "/opt/arroxy/arroxy" };
const portable: Install = { kind: "portable", file: "D:\\Arroxy.exe" };
const windows = { APPDATA: "C:\\R", LOCALAPPDATA: "C:\\L" };

// `folders`: each folder there is, with the names it holds.
const offer = (
  platform: NodeJS.Platform,
  install: Install,
  folders: { readonly [folder: string]: ReadonlyArray<string> },
  env: PlaceFacts["env"] = {},
) =>
  extensionOffer(
    install,
    both,
    lookForBrowsers(undefined, () =>
      browsersHere({ platform, env, home: "/h" }, async (folder) => folders[folder]),
    ),
    listings,
  );
const support = "/h/Library/Application Support";

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "a browser that has run, and not Chrome where Arroxy made its folder for Brave",
    offer("darwin", mac, {
      [`${support}/BraveSoftware/Brave-Browser`]: ["Default", "Local State"],
      [`${support}/Google/Chrome`]: [".DS_Store", "NativeMessagingHosts"],
    }),
    { browsers: [{ browser: "brave", reach: "yes", page: pages.chrome }] },
  ],
  [
    "one from a Snap or a Flatpak with what its sandbox allows, beside the same one installed the usual way",
    offer("linux", tarball, {
      "/h/.config/mozilla": ["firefox"],
      "/h/.mozilla": ["firefox", "native-messaging-hosts"],
      "/h/snap/firefox": ["common"],
      "/h/snap/chromium": ["common"],
      "/h/.var/app/org.mozilla.firefox": ["config"],
    }),
    {
      browsers: [
        { browser: "firefox", reach: "yes", page: pages.firefox },
        { browser: "firefox", reach: "asks", sandbox: "snap", page: pages.firefox },
        { browser: "firefox", reach: "sandboxed", sandbox: "flatpak" },
        { browser: "chromium", reach: "sandboxed", sandbox: "snap" },
      ],
    },
  ],
  [
    "Edge with the page in Google's store, which it asks about first, Opera as still to come though Google's has it, and the portable Arroxy's limit",
    offer(
      "win32",
      portable,
      {
        "C:\\L\\Microsoft\\Edge\\User Data": ["Default"],
        "C:\\R\\Mozilla\\Firefox": ["Profiles"],
        "C:\\R\\Opera Software\\Opera Stable": ["Default"],
      },
      windows,
    ),
    {
      browsers: [
        { browser: "firefox", reach: "yes", page: pages.firefox },
        { browser: "opera", reach: "coming" },
        { browser: "edge", reach: "yes", page: pages.chrome, otherStore: true },
      ],
      limit: "while_open",
    },
  ],
] as const)("the browsers here: %s", ([, offered, want]) =>
  Effect.gen(function* () {
    expect(yield* offered).toEqual(want);
  }),
);

// `/.flatpak-info` is hand-written, modeled on flatpak-metadata(5).
it.effect(
  "in Arroxy's own Flatpak each browser is unsure and names what to share, until the person has shared it to write in",
  () =>
    Effect.gen(function* () {
      const offered = (filesystems: string) =>
        Effect.map(
          extensionOffer(
            { kind: "flatpak" },
            both,
            lookForBrowsers(
              flatpakOf(`[Context]\nfilesystems=xdg-download;${filesystems}\n`, {}, "/h"),
              () => Promise.reject(new Error("looked")),
            ),
            listings,
          ),
          (o) => ({
            limit: o?.limit,
            firefox: o?.browsers.find((b) => b.browser === "firefox"),
            chrome: o?.browsers.find((b) => b.browser === "chrome"),
          }),
        );
      const share = "~/.mozilla/native-messaging-hosts:create";
      const unshared = (browser: string, page: string, folder: string) => ({
        browser,
        reach: "unshared",
        unsure: true,
        page,
        share: {
          files: [folder],
          command: `flatpak override --user --filesystem=${folder} io.github.antonio_orionus.Arroxy`,
        },
      });
      const chrome = unshared(
        "chrome",
        pages.chrome,
        "~/.config/google-chrome/NativeMessagingHosts:create",
      );
      const limit = "from_flatpak";
      const firefox = unshared("firefox", pages.firefox, share);
      expect(yield* offered("~/.mozilla:ro;")).toEqual({ limit, firefox, chrome });
      expect(yield* offered(`${share};`)).toEqual({
        limit,
        firefox: { browser: "firefox", reach: "yes", unsure: true, page: pages.firefox },
        chrome,
      });
    }),
);

it.effect(
  "a store offers the extension only while this build has its page and the tools list names it, and with none no folder is looked at",
  () =>
    Effect.gen(function* () {
      let named: ReadonlyArray<"firefox" | "chrome" | "edge"> = [];
      let looked = 0;
      const offered = Effect.map(
        extensionOffer(
          mac,
          () => named,
          lookForBrowsers(undefined, async () => {
            looked++;
            return (["firefox", "chrome", "edge"] as const).map((browser) => ({
              browser,
              reach: "yes" as const,
            }));
          }),
          { firefox: listings.firefox, chrome: listings.chrome },
        ),
        (o) => o?.browsers.map((b) => b.page),
      );
      expect(yield* offered).toBeUndefined();
      // Named, but this build has no page of it.
      named = ["edge"];
      expect(yield* offered).toBeUndefined();
      expect(looked).toBe(0);
      named = ["firefox", "edge"];
      expect(yield* offered).toEqual([pages.firefox, undefined, undefined]);
      named = ["chrome"];
      expect(yield* offered).toEqual([undefined, pages.chrome, undefined]);
      named = [];
      expect(yield* offered).toBeUndefined();
    }),
);
