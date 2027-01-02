// The third-party notices a package carries (bundle.ts): every npm
// package whose files the build read into the app's bundles, its licence
// as its own package.json names it and the licence and notice files it
// ships, which MIT, BSD, Apache-2.0 and the like require in every copy; and
// the notice of each piece of code copied into Arroxy's own files, which
// stands there in one comment with its licence's whole text.
// Electron's and Chromium's own the packager keeps beside the binary
// (electron-builder 26.18.0, `retainElectronLicenseFiles`); the tools a
// core downloads carry theirs on the tools hosts.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Plugin } from "vite";

// The packages a stylesheet's `@import`s name, such as `@import
// "tailwindcss"`, which Tailwind's plugin reads on its own, so they are no
// modules of the build: each found in the nearest `node_modules` above the
// stylesheet that holds it.  The repo's own stylesheets it imports are
// followed; a package's own one that imports another package is not.
const importedPackages = (stylesheet: string): ReadonlyArray<string> => {
  const css = fs.readFileSync(stylesheet, "utf8");
  return [...css.matchAll(/@import\s+["']([^"'/][^"']*)["']/g)].flatMap(([, spec = ""]) => {
    if (spec.startsWith(".")) return importedPackages(path.join(path.dirname(stylesheet), spec));
    const name = spec
      .split("/")
      .slice(0, spec.startsWith("@") ? 2 : 1)
      .join("/");
    for (let dir = path.dirname(stylesheet); ; dir = path.dirname(dir)) {
      const manifest = path.join(dir, "node_modules", name, "package.json");
      if (fs.existsSync(manifest)) return [fs.realpathSync(manifest)];
      if (path.dirname(dir) === dir) return [];
    }
  });
};

/**
 * A build plugin that adds to `files` every module the build's output
 * holds, and the package.json of each package the build's own
 * stylesheets import.
 */
export const readFiles = (files: Set<string>): Plugin => ({
  name: "arroxy-read-files",
  generateBundle(_, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      for (const id of chunk.moduleIds) {
        files.add(id);
        const file = id.replace(/\?.*$/, "");
        if (file.endsWith(".css") && !file.split(/[\\/]/).includes("node_modules"))
          for (const imported of importedPackages(file)) files.add(imported);
      }
    }
  },
});

// The installed package `file` belongs to: the nearest folder above it
// with a package.json that names a package, under node_modules; none for
// the repo's own files.
const packageOf = (file: string): string | undefined => {
  if (!file.split(/[\\/]/).includes("node_modules")) return undefined;
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const manifest = path.join(dir, "package.json");
    if (fs.existsSync(manifest)) {
      const { name, version } = JSON.parse(fs.readFileSync(manifest, "utf8")) as {
        name?: unknown;
        version?: unknown;
      };
      if (typeof name === "string" && typeof version === "string") return dir;
    }
    if (path.basename(dir) === "node_modules" || path.dirname(dir) === dir) return undefined;
  }
};

// A package.json `repository` as a web address: npm's shorthands
// (`owner/repo`, `github:owner/repo`) and git's SSH and `git://` forms of
// a GitHub address become its https page.
const webAddress = (repository: string): string => {
  const plain = repository.replace(/^git\+/, "").replace(/\.git$/, "");
  const github =
    /^(?:github:|(?:ssh:\/\/)?git@github\.com[:/]|git:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)$/.exec(
      plain,
    );
  return github === null
    ? plain.replace(/^git:\/\//, "https://")
    : `https://github.com/${github[1]}`;
};

const NOTICE_FILE = /^(licen[cs]e|copying|notice)([.\-_].*)?$/i;

/**
 * The notices of code copied into the repo's own `file`: each comment, of
 * `//` lines or a block of its own lines, that holds the whole MIT licence,
 * without its slashes and stars.  It throws where the file names a copyright
 * outside such a comment, since the package would then go out without that
 * notice.
 */
const copiedNotices = (file: string): ReadonlyArray<string> => {
  const text = fs.readFileSync(file, "utf8");
  const notices = (text.match(/(?:^[ \t]*\/\/.*\r?\n)+|^[ \t]*\/\*[^]*?\*\//gm) ?? []).filter((c) =>
    /Permission is hereby granted[^]*DEALINGS IN THE[\s/*]+SOFTWARE\./i.test(c),
  );
  const rest = notices.reduce((left, n) => left.replace(n, ""), text);
  if (/Copyright\s+(\(c\)|©|\d{4})/i.test(rest))
    throw new Error(
      `${file} names a copyright without its licence: put both in one comment, with the whole MIT text (for another licence, teach copiedNotices to read it), so the package carries it`,
    );
  return notices.map((n) => n.replace(/^[ \t]*(?:\/\/|\/\*+|\*\/|\*) ?/gm, "").trim());
};

/**
 * The text of THIRD_PARTY_NOTICES.txt for the packages `files` belong to
 * (`readFiles`), one entry each, by name: its name, version and licence,
 * where its source is, then each licence or notice file it ships at its
 * root or beside one of `files`, as fonts have their own, or a line saying
 * it ships none; then the notices of code copied into the repo's own among
 * `files`.
 */
export const thirdPartyNotices = (files: Iterable<string>): string => {
  const roots = new Map<string, string>();
  // Of each, the folders in it that hold one of `files`.
  const folders = new Map<string, Set<string>>();
  const own = new Set<string>();
  for (const f of files) {
    const file = f.replace(/^\0/, "").replace(/\?.*$/, "");
    const root = packageOf(file);
    if (root === undefined) {
      if (!file.split(/[\\/]/).includes("node_modules") && fs.existsSync(file)) own.add(file);
      continue;
    }
    const { name, version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const id = `${name}@${version}`;
    roots.set(id, root);
    const within = path.relative(root, path.dirname(file));
    folders.set(id, (folders.get(id) ?? new Set([""])).add(within));
  }
  const entries = [...roots].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const rule = "=".repeat(78);
  const parts = entries.map(([id, root]) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
      name: string;
      version: string;
      license?: unknown;
      licenses?: ReadonlyArray<{ type?: unknown }>;
      repository?: string | { url?: unknown };
    };
    // Where its source is, which MPL-2.0 and LGPL require a copy to say:
    // its repository, else its files as npm serves them.
    const repository =
      typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
    const source =
      typeof repository === "string"
        ? webAddress(repository)
        : `https://www.npmjs.com/package/${manifest.name}/v/${manifest.version}?activeTab=code`;
    const licence =
      typeof manifest.license === "string"
        ? manifest.license
        : (manifest.licenses?.map((l) => String(l.type)).join(" OR ") ?? "not stated");
    const texts = [...folders.get(id)!]
      .toSorted()
      .flatMap((folder) =>
        fs
          .readdirSync(path.join(root, folder))
          .filter((f) => NOTICE_FILE.test(f))
          .toSorted()
          .map((f) => path.join(folder, f)),
      )
      .filter((f) => fs.statSync(path.join(root, f)).isFile())
      .map((f) => `--- ${f} ---\n${fs.readFileSync(path.join(root, f), "utf8").trimEnd()}\n`);
    return [
      `${id}`,
      `Licence: ${licence}`,
      `Source: ${source}`,
      "",
      ...(texts.length > 0 ? texts : ["(The package ships no licence or notice file.)\n"]),
    ].join("\n");
  });
  const copied = [...own]
    .toSorted()
    .flatMap((file) =>
      copiedNotices(file).map((n) => `Copied into ${path.basename(file)}\n\n${n}\n`),
    );
  return [
    "Arroxy includes the following third-party software, each under its own licence.",
    "",
    ...[...parts, ...copied].flatMap((p) => [rule, p]),
  ].join("\n");
};
