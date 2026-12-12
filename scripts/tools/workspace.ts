// A script of Arroxy's own as build.ts serves it (a `workspace` pin, the
// `bgutils` minter): its archive and its source, both made from the
// folder `pnpm deploy --prod --config.node-linker=hoisted` writes for its
// package, so each changes only when what the archive is built from does.

import * as fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as path from "node:path";
import { thirdPartyNotices } from "../../packages/shell/package/notices.ts";
import { mirrored } from "./mirror.ts";

// pnpm's own records of an install, which name its time and the machine's
// folders, and its packages' commands, links on POSIX, which nothing runs.
const INSTALL_RECORDS = [".bin", ".pnpm", ".modules.yaml", ".pnpm-workspace-state-v1.json"];

/**
 * Fills `stage` with the script's archive from `deployed`: its packages'
 * node_modules without pnpm's records of the install, `<entry>.mjs` (its
 * `src/<entry>.ts` with the types stripped) beside a package.json of
 * `{"type":"module"}`, `licence` as LICENSE.txt and THIRD_PARTY_NOTICES.txt,
 * the licence and notice files of each package in node_modules.
 */
export const stageScript = (o: {
  readonly deployed: string;
  readonly entry: string;
  readonly licence: string; // Arroxy's LICENSE
  readonly stage: string;
}): void => {
  const modules = path.join(o.stage, "node_modules");
  fs.mkdirSync(o.stage, { recursive: true });
  fs.cpSync(path.join(o.deployed, "node_modules"), modules, {
    recursive: true,
    verbatimSymlinks: true,
  });
  for (const record of INSTALL_RECORDS)
    fs.rmSync(path.join(modules, record), { recursive: true, force: true });
  fs.writeFileSync(
    path.join(o.stage, "THIRD_PARTY_NOTICES.txt"),
    thirdPartyNotices(
      (fs.readdirSync(modules, { recursive: true }) as Array<string>)
        .filter((f) => path.basename(f) === "package.json")
        .map((f) => path.join(modules, f)),
    ),
  );
  const source = fs.readFileSync(path.join(o.deployed, "src", `${o.entry}.ts`), "utf8");
  fs.writeFileSync(path.join(o.stage, `${o.entry}.mjs`), stripTypeScriptTypes(source));
  fs.writeFileSync(path.join(o.stage, "package.json"), '{"type":"module"}\n');
  fs.copyFileSync(o.licence, path.join(o.stage, "LICENSE.txt"));
};

/**
 * Fills `to` with the script's source: exactly what its archive is built
 * from, `deployed`'s package.json (each dependency's version resolved),
 * pnpm-lock.yaml (every package it installs) and `src/<entry>.ts`, with
 * `licence` as LICENSE.  The rest pnpm deploy writes, such as its
 * workspace settings, changes with pnpm or the repository, not the build.
 */
export const scriptSource = (o: {
  readonly deployed: string;
  readonly entry: string;
  readonly licence: string;
  readonly to: string;
}): void => {
  fs.mkdirSync(path.join(o.to, "src"), { recursive: true });
  for (const rel of ["package.json", "pnpm-lock.yaml", path.join("src", `${o.entry}.ts`)])
    fs.copyFileSync(path.join(o.deployed, rel), path.join(o.to, rel));
  fs.copyFileSync(o.licence, path.join(o.to, "LICENSE"));
};

/**
 * pnpm's arguments that write the script's package `name` into `deployed`
 * as its archive and source are built from.  With a `mirror` (build.ts
 * `--mirror`), npm's registry is read through it, since a runner that has
 * one may reach nothing else.
 */
export const deployArgs = (o: {
  readonly name: string;
  readonly deployed: string;
  readonly mirror?: string | undefined;
}): ReadonlyArray<string> => [
  "--filter",
  o.name,
  "deploy",
  "--prod",
  "--config.node-linker=hoisted",
  ...(o.mirror === undefined
    ? []
    : ["--registry", mirrored(o.mirror, "https://registry.npmjs.org/")]),
  o.deployed,
];
