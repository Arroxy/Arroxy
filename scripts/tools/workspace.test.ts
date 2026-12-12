import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { deployArgs, scriptSource, stageScript } from "./workspace.ts";

// Hand-written, modeled on what `pnpm deploy --prod
// --config.node-linker=hoisted` (pnpm 12.16.1) wrote for packages/bgutils:
// the package's files with its dependencies' versions resolved, its
// lockfile and workspace settings, and node_modules with a hoisted and a
// scoped package beside pnpm's records of the install.
const deployed = () => {
  const dir = tempFolder("deployed");
  const files: Record<string, string> = {
    "package.json": '{"name":"@arroxy/minter","dependencies":{"dep":"1.0.0"}}\n',
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "pnpm-workspace.yaml": "packages:\n- '.'\nallowBuilds:\n  electron: true\n",
    "tsconfig.json": "{}\n",
    "src/minter.ts": 'import type { Start } from "./protocol.ts";\nconst n: number = 1;\n',
    "src/protocol.ts": "export type Start = {};\n",
    "node_modules/dep/package.json": '{"name":"dep","version":"1.0.0","license":"MIT"}\n',
    "node_modules/dep/LICENSE": "MIT licence of dep\n",
    "node_modules/@scope/lib/package.json":
      '{"name":"@scope/lib","version":"2.0.0","license":"ISC"}\n',
    "node_modules/.bin/dep": "#!/bin/sh\n",
    "node_modules/.pnpm/lock.yaml": "lockfileVersion: '9.0'\n",
    "node_modules/.modules.yaml": '{"prunedAt":"Fri, 20 Nov 2026 18:35:44 GMT"}\n',
    "node_modules/.pnpm-workspace-state-v1.json": '{"lastValidatedTimestamp":1795199744861}\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const licence = path.join(tempFolder("repo"), "LICENSE");
  fs.writeFileSync(licence, "GNU AFFERO GENERAL PUBLIC LICENSE\n");
  return { dir, licence };
};

const filesIn = (dir: string) =>
  (fs.readdirSync(dir, { recursive: true }) as Array<string>)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .map((f) => f.split(path.sep).join("/"))
    .toSorted();

it("stages the script's archive with its packages, its entry as JavaScript, Arroxy's licence and its packages' notices, and none of pnpm's records of the install", () => {
  const { dir, licence } = deployed();
  const stage = tempFolder("stage");
  stageScript({ deployed: dir, entry: "minter", licence, stage });
  expect(filesIn(stage)).toEqual([
    "LICENSE.txt",
    "THIRD_PARTY_NOTICES.txt",
    "minter.mjs",
    "node_modules/@scope/lib/package.json",
    "node_modules/dep/LICENSE",
    "node_modules/dep/package.json",
    "package.json",
  ]);
  expect(fs.readFileSync(path.join(stage, "LICENSE.txt"), "utf8")).toBe(
    "GNU AFFERO GENERAL PUBLIC LICENSE\n",
  );
  const notices = fs.readFileSync(path.join(stage, "THIRD_PARTY_NOTICES.txt"), "utf8");
  for (const said of ["dep@1.0.0", "MIT licence of dep", "@scope/lib@2.0.0"])
    expect(notices).toContain(said);
  const minter = fs.readFileSync(path.join(stage, "minter.mjs"), "utf8");
  expect(minter).toContain("const n");
  expect(minter).not.toContain(": number");
  expect(JSON.parse(fs.readFileSync(path.join(stage, "package.json"), "utf8"))).toEqual({
    type: "module",
  });
});

// The hosts serve one source file per version, so it holds only what the
// archive is built from: pnpm's workspace settings or a type-only file
// changing must not change it.
it("takes as the script's source exactly what its archive is built from, with Arroxy's licence", () => {
  const { dir, licence } = deployed();
  const to = tempFolder("own");
  scriptSource({ deployed: dir, entry: "minter", licence, to });
  expect(filesIn(to)).toEqual(["LICENSE", "package.json", "pnpm-lock.yaml", "src/minter.ts"]);
  for (const rel of ["package.json", "pnpm-lock.yaml", "src/minter.ts"])
    expect(fs.readFileSync(path.join(to, rel), "utf8")).toBe(
      fs.readFileSync(path.join(dir, rel), "utf8"),
    );
  expect(fs.readFileSync(path.join(to, "LICENSE"), "utf8")).toBe(
    "GNU AFFERO GENERAL PUBLIC LICENSE\n",
  );
});

it("a workspace pin's deploy reads npm's registry through the runner's mirror when it has one, and through pnpm's own setting when it doesn't", () => {
  // A mirror serves https://<host>/<path> at <mirror>/<host>/<path>; the
  // macOS runner's VM reaches nothing but its mirror, so a deploy that went
  // to npm itself hung until the job's limit.
  const registry = (mirror?: string) => {
    const a = deployArgs({ name: "@arroxy/minter", deployed: "/out/deployed", mirror });
    const at = a.indexOf("--registry");
    return at === -1 ? undefined : a[at + 1];
  };
  expect({
    mirror: registry("http://192.168.1.2:8081/"),
    noSlash: registry("http://192.168.1.2:8081"),
    none: registry(undefined),
  }).toEqual({
    mirror: "http://192.168.1.2:8081/registry.npmjs.org/",
    noSlash: "http://192.168.1.2:8081/registry.npmjs.org/",
    none: undefined,
  });
});
