// Builds the extension: one folder for each store, ready to load or to zip.
//
//     pnpm --filter @arroxy/extension build [--release] [--out <folder>] [store…]
//
// The stores differ in their manifest alone.  Nothing is minified, so a
// store's reader and anyone else can read what runs.
//
// A build that isn't a release goes by ids and a host name of its own, as the
// app's does (packages/shell/src/browsers.ts), so neither reaches the other's.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { HOST_NAME } from "@arroxy/contract/browserHost";
import { FIREFOX_ID } from "@arroxy/os/browsers";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, type InlineConfig, type Plugin } from "vite";
import { readFiles, thirdPartyNotices } from "../shell/package/notices.ts";
import type { Catalog } from "./src/words.ts";

export const stores = ["firefox", "edge", "opera", "chrome"] as const;
export type Store = (typeof stores)[number];

const here = fileURLToPath(new URL(".", import.meta.url));
const at = (...p: ReadonlyArray<string>) => path.join(here, ...p);
const HOST: typeof HOST_NAME = "com.arroxy.browser";
/** The public key a test build's id in Chrome's family follows from; the app's test build lets that id in. */
const TEST_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwJYZwEp54/4WSucnWsvZc9WiFmPvI3599c595W2pkJXZwLYAsukXaJfxli8gQ73dPbBvwrPUuxXWyk42keM2UHEBGf/Tb+FUUG56VA7tQ9qFA2yjS2/0+3DZeppvy85cUNJv5TbhxIdqmokAI7n+E3oYFFYrYNe+co07whhJN6edqQLOHpWowddiNgRsZtMOmovN1DByVOBUvH3Q15XV+F2tz82xyecc8/qm4Ba+vOxRsZkXLnOeRfICYo0r45NazT1YoOFHlBBZsW0SMG5yABn1/2rSD028NLUT0OQ0nMTRRPRm8gzcznf25d1yNKH2HAcj8ZQ9cJstbMRKMwTtUQIDAQAB";
/** That id. */
export const TEST_ID = "ebmginbnfighmnfehadhhpleggmbgngo";

// ---- Words.

/** A language as the browsers' `_locales` folders name it. */
const folderOf = (lang: string) =>
  ({ "zh-Hans": "zh_CN", "zh-Hant": "zh_TW" })[lang] ?? lang.replaceAll("-", "_");
const json = (p: string): unknown => JSON.parse(fs.readFileSync(p, "utf8"));
const languages = (): ReadonlyArray<string> =>
  fs
    .readdirSync(at("src/locales"))
    .filter((f) => f.endsWith(".json") && !f.endsWith(".source.json"))
    .map((f) => f.slice(0, -".json".length));
const words = (lang: string): Catalog => {
  const app = json(at("../client/src/locales", `${lang}.json`)) as {
    readonly value: {
      readonly BuiltInCode: Catalog["profile"];
      readonly StartingGroupCode: Catalog["group"];
    };
    readonly setting: { readonly browser_extension: string };
  };
  const pages = json(at("../renderer/src/locales", `${lang}.json`)) as {
    readonly settings: { readonly section: { readonly extension: string } };
  };
  return {
    own: json(at("src/locales", `${lang}.json`)) as Catalog["own"],
    profile: app.value.BuiltInCode,
    group: app.value.StartingGroupCode,
    app: { switch: app.setting.browser_extension, page: pages.settings.section.extension },
  };
};
/** What the browser itself shows: the manifest's words, the right-click menu's and the hints of the toolbar's icon. */
const browsers = ({ own: { manifest, menu, bar } }: Catalog) =>
  Object.fromEntries(
    Object.entries({
      name: manifest.name,
      description: manifest.description,
      command: manifest.command,
      menuLink: menu.link,
      menuImage: menu.image,
      menuVideo: menu.video,
      menuAudio: menu.audio,
      menuPage: menu.page,
      barGetting: bar.getting,
      barGot: bar.got,
    }).map(([k, message]) => [k, { message }]),
  );

// ---- The manifest.

interface How {
  readonly release?: boolean;
  /** Every site and its cookies allowed from the start, for a test, which can't answer the browser's own question. */
  readonly everywhere?: boolean;
  /** And the browser's own downloads, for the same reason. */
  readonly downloads?: boolean;
}

/** The oldest browsers it runs in: `URL.parse` came to Chrome's family with 126. */
const CHROME = "126";
const FIREFOX = "140";
/** What a page outside the extension may put in a frame. */
const FRAMES = ["button.html", "view.html"];
const manifest = (store: Store, { release, everywhere, downloads }: How) => {
  const firefox = store === "firefox";
  const { version } = json(at("package.json")) as { readonly version: string };
  return {
    manifest_version: 3,
    name: "__MSG_name__",
    description: "__MSG_description__",
    version,
    default_locale: "en",
    icons: { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png", 128: "icons/128.png" },
    action: {
      default_icon: "icons/48.png",
      default_title: "Arroxy",
      default_popup: "view.html?popup",
    },
    background: firefox ? { scripts: ["back.js"] } : { service_worker: "back.js" },
    permissions: [
      "activeTab",
      // Wakes the background for what still waits once the browser stopped it (alarms.ts).
      "alarms",
      "contextMenus",
      "nativeMessaging",
      "scripting",
      "storage",
      ...(everywhere ? ["cookies"] : []),
      ...(downloads ? ["downloads"] : []),
    ],
    optional_permissions: [...(everywhere ? [] : ["cookies"]), ...(downloads ? [] : ["downloads"])],
    [everywhere ? "host_permissions" : "optional_host_permissions"]: ["*://*/*"],
    commands: {
      "download-page": {
        suggested_key: { default: "Alt+Shift+D" },
        description: "__MSG_command__",
      },
    },
    web_accessible_resources: [
      {
        resources: FRAMES,
        matches: ["*://*/*"],
        // Chrome's family gives each session an address of its own, so no page can tell who has the extension.
        ...(firefox ? {} : { use_dynamic_url: true }),
      },
    ],
    // Nothing from elsewhere runs or loads in our pages, and they send nothing anywhere.
    content_security_policy: {
      extension_pages:
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    },
    ...(firefox
      ? {
          // Its page in the store is there for anyone to find, so whoever has no Arroxy is led to it.
          // The other stores' pages open only from Arroxy's own links.
          homepage_url: "https://arroxy.com",
          browser_specific_settings: {
            gecko: {
              id: release ? FIREFOX_ID : "extension-test@arroxy.com",
              strict_min_version: `${FIREFOX}.0`,
              // What goes to Arroxy on this computer counts too.
              data_collection_permissions: {
                required: ["browsingActivity", "websiteContent"],
                // Asked for with `cookies`, and with `downloads`: what the browser began to download.
                optional: ["authenticationInfo", "websiteActivity"],
              },
            },
          },
        }
      : {
          minimum_chrome_version: CHROME,
          ...(release ? {} : { key: TEST_KEY }),
        }),
  };
};

// ---- The code.

/** The contract's schemas and the app's clients run on Effect, several times the size of all else here. */
const noEffect: Plugin = {
  name: "no-effect",
  resolveId: (to, from) => {
    if (/^effect(\/|$)/.test(to)) throw new Error(`${from} would bring Effect into the extension`);
    return undefined;
  },
};

/** Builds one store's folder, in place of what it holds: always what ships, whatever this process runs as. */
export const buildExtension = async (store: Store, out: string, how: How = {}): Promise<void> => {
  // Vite compiles for what the environment says, so a test's own build would be another program.
  const was = process.env["NODE_ENV"];
  process.env["NODE_ENV"] = "production";
  try {
    await make(store, out, how);
  } finally {
    if (was === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = was;
  }
};
const make = async (store: Store, out: string, how: How): Promise<void> => {
  const release = how.release === true;
  fs.rmSync(out, { recursive: true, force: true });
  const langs = languages();
  const common: InlineConfig = {
    root: here,
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    define: {
      "process.env.NODE_ENV": '"production"',
      __HOST_NAME__: JSON.stringify(release ? HOST : `${HOST}.test`),
      __LANGUAGES__: JSON.stringify(langs),
    },
    resolve: { alias: { "@": at("../renderer/src") } },
  };
  const target = [`chrome${CHROME}`, `firefox${FIREFOX}`];
  /** What the bundles were made of, for the notices that go with it. */
  const files = new Set<string>();
  // One after another, as each after the first adds to the folder.
  await build({
    ...common,
    base: "/",
    plugins: [noEffect, react(), tailwindcss(), readFiles(files)],
    build: {
      outDir: out,
      emptyOutDir: false,
      minify: false,
      target,
      modulePreload: false,
      rolldownOptions: { input: at("view.html") },
    },
  });
  for (const [name, entry] of [
    ["page", "src/page/index.ts"],
    ["back", "src/background/index.ts"],
    ["button", "src/frame/button.ts"],
  ] as const)
    await build({
      ...common,
      plugins: [noEffect, readFiles(files)],
      build: {
        outDir: out,
        emptyOutDir: false,
        minify: false,
        target,
        modulePreload: false,
        rolldownOptions: {
          input: at(entry),
          output: { format: "iife", entryFileNames: `${name}.js` },
        },
      },
    });
  for (const f of ["button.html", "button.css"])
    fs.copyFileSync(at(f === "button.css" ? "src/frame" : ".", f), path.join(out, f));
  fs.cpSync(at("icons"), path.join(out, "icons"), { recursive: true });
  const write = (p: string, x: unknown) => {
    fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true });
    fs.writeFileSync(path.join(out, p), `${JSON.stringify(x, null, 2)}\n`);
  };
  for (const lang of langs) {
    const all = words(lang);
    write(`locales/${lang}.json`, all);
    write(`_locales/${folderOf(lang)}/messages.json`, browsers(all));
  }
  write("manifest.json", manifest(store, how));
  fs.copyFileSync(at("../../LICENSE"), path.join(out, "LICENSE"));
  fs.writeFileSync(path.join(out, "THIRD_PARTY_NOTICES.txt"), thirdPartyNotices(files));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { release: { type: "boolean" }, out: { type: "string" } },
  });
  const named = positionals.map((p) => {
    const store = stores.find((s) => s === p);
    if (!store) throw new Error(`no store ${p}: one of ${stores.join(", ")}`);
    return store;
  });
  const out = path.resolve(values.out ?? at("dist"));
  for (const store of named.length ? named : stores) {
    await buildExtension(store, path.join(out, store), { release: values.release === true });
    console.log(path.join(out, store));
  }
}
