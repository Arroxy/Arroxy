// Takes the files Arroxy uses from a stable release of T3 Code (MIT) into this
// folder, as they are, at the paths they have there:
//
//   git clone https://github.com/pingdotgg/t3code.git <clone>
//   node vendor/t3code/take.ts <clone> v0.1.18
//
// It starts from `entries` and follows every import, types included, so a file
// T3 adds, moves or drops needs no change here.  It runs nothing of T3's.  Then
// it applies `patches/`, in order: the only place where a file here may differ
// from T3's.  A patch that no longer fits stops the take and names the file.
//
// Each package gets a manifest of its own making, with T3's name and exports,
// and only the outside packages these files import: Effect at this workspace's
// version, which these files also compile and run on, the rest at T3's.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const entries = [
  // Any agent that speaks ACP, OpenCode among them.
  "packages/provider-acp/src/server/AcpSessionRuntime.ts",
  // Codex, through its app server.
  "packages/effect-codex-app-server/src/client.ts",
  // A QR code (Project Nayuki's), which the window draws.
  "packages/shared/src/qrCode.ts",
];

// Packages these files import for their types alone, or are handed by T3's app
// and never load themselves: `typesOnly.d.ts` stands in for them, so that no
// native module and nothing without an open licence is installed.
const typesOnly = new Set(["koffi"]);

const here = import.meta.dirname;
const [clone, tag] = process.argv.slice(2);
if (clone === undefined || !/^v\d+\.\d+\.\d+$/.test(tag ?? "")) {
  console.error("usage: node take.ts <clone of t3code> <a stable release's tag, such as v0.1.18>");
  process.exit(64);
}
const git = (...a: ReadonlyArray<string>) =>
  execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", maxBuffer: 2 ** 28 });
const commit = git("rev-parse", `${tag}^{commit}`).trim();
const all = new Set(git("ls-tree", "-r", "--name-only", commit).split("\n"));
const texts = new Map<string, string>();
const read = (f: string): string => {
  let t = texts.get(f);
  if (t === undefined) texts.set(f, (t = git("show", `${commit}:${f}`)));
  return t;
};

interface Manifest {
  readonly name: string;
  readonly version?: string;
  readonly exports?: string | Record<string, unknown>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}
const packages = new Map<string, { readonly dir: string; readonly manifest: Manifest }>();
for (const f of all)
  if (/^(packages|apps)\/[^/]+\/package\.json$/.test(f)) {
    const manifest = JSON.parse(read(f)) as Manifest;
    packages.set(manifest.name, { dir: path.posix.dirname(f), manifest });
  }

const target = (v: unknown): string | undefined => {
  if (typeof v === "string") return v;
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  return target(o["types"] ?? o["import"] ?? o["default"]);
};
const inExports = (m: Manifest, sub: string): string | undefined => {
  const e = typeof m.exports === "string" ? { ".": m.exports } : (m.exports ?? {});
  if (sub in e) return target(e[sub]);
  for (const [k, v] of Object.entries(e)) {
    const [before, after] = k.split("*");
    if (after === undefined || before === undefined) continue;
    if (sub.startsWith(before) && sub.endsWith(after))
      return target(v)?.replace("*", sub.slice(before.length, sub.length - after.length));
  }
  return undefined;
};
const onDisk = (p: string) =>
  [p, `${p}.ts`, `${p}.tsx`, `${p}/index.ts`, p.replace(/\.m?js$/, ".ts")].find((x) => all.has(x));
const packageOf = (s: string) =>
  s
    .split("/")
    .slice(0, s.startsWith("@") ? 2 : 1)
    .join("/");

const specifiers =
  /^[ \t]*(?:import|export)\b(?:[^;'"`]*?\bfrom\b)?\s*["']([^"'\n]+)["']|\bimport\(\s*["']([^"'\n]+)["']/gm;
// Whether the `import("…")` at `at` is a type, as in `typeof import("koffi")`.
const typeQuery = (f: string, at: number) =>
  /typeof\s+$/.test(
    read(f)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .slice(0, at),
  );
const files = new Set<string>();
const outside = new Map<string, Set<string>>(); // package folder -> outside packages
const inside = new Map<string, Set<string>>(); // package folder -> T3's own
const add = (m: Map<string, Set<string>>, k: string, v: string) =>
  m.set(k, (m.get(k) ?? new Set()).add(v));
const folderOf = (f: string) => f.split("/").slice(0, 2).join("/");
const todo = [...entries];
for (let f = todo.pop(); f !== undefined; f = todo.pop()) {
  if (files.has(f)) continue;
  if (!all.has(f)) throw new Error(`${tag} has no ${f}: an entry moved`);
  files.add(f);
  if (!/\.tsx?$/.test(f)) continue;
  for (const m of read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(specifiers)) {
    const s = m[1] ?? m[2] ?? "";
    if (s.startsWith("node:")) continue;
    const name = packageOf(s);
    if (typesOnly.has(name) && !/^\s*import\s+type\b/.test(m[0]) && !typeQuery(f, m.index))
      throw new Error(`${f} loads ${name}, which was imported for its types alone until now`);
    const own = packages.get(name);
    if (s.startsWith(".")) {
      const to = onDisk(path.posix.join(path.posix.dirname(f), s));
      if (to === undefined) throw new Error(`${f} imports ${s}, which isn't there`);
      todo.push(to);
    } else if (own !== undefined) {
      const at = inExports(own.manifest, `.${s.slice(name.length)}`);
      const to = at === undefined ? undefined : onDisk(path.posix.join(own.dir, at));
      if (to === undefined) throw new Error(`${f} imports ${s}, which ${name} doesn't export`);
      if (folderOf(f) !== own.dir) add(inside, folderOf(f), name);
      todo.push(to);
    } else if (!typesOnly.has(name)) add(outside, folderOf(f), name);
  }
}

// T3's versions, its catalog's where it names one.
const workspace = read("pnpm-workspace.yaml");
const block = /^catalog:\n((?:[ \t]+.*\n|\n)*)/m.exec(workspace)?.[1] ?? "";
const catalog = new Map(
  [...block.matchAll(/^\s+"?([^":\n]+)"?:\s*"?([^"\n#]+?)"?\s*(?:#.*)?$/gm)].map((m) => [
    m[1] ?? "",
    m[2] ?? "",
  ]),
);
const lock = read("pnpm-lock.yaml");
const versionOf = (dir: string, name: string): string | undefined => {
  const m = [...packages.values()].find((p) => p.dir === dir)?.manifest;
  const v = m?.dependencies?.[name] ?? m?.devDependencies?.[name];
  if (v === "catalog:") return catalog.get(name);
  // A types-only name, such as `mdast`, comes as `@types/…`.
  return (
    v ?? /^\d[\w.-]*/.exec(new RegExp(`^  '?${name}@([^':(]+)`, "m").exec(lock)?.[1] ?? "")?.[0]
  );
};

for (const d of ["packages", "apps"])
  fs.rmSync(path.join(here, d), { recursive: true, force: true });
const write = (f: string, text: string) => {
  const to = path.join(here, f);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text);
};
for (const f of files) write(f, read(f));
write("LICENSE", read("LICENSE"));
for (const dir of new Set([...files].map(folderOf))) {
  // Beside each manifest, since the app's notices take a package's licence and
  // source from its own folder (packages/shell/package/notices.ts).
  write(`${dir}/LICENSE`, read("LICENSE"));
  const own = [...packages.values()].find((p) => p.dir === dir);
  if (own === undefined) throw new Error(`no package at ${dir}`);
  const dependencies: Record<string, string> = {};
  for (const name of [...(inside.get(dir) ?? [])].sort()) dependencies[name] = "workspace:*";
  for (const name of [...(outside.get(dir) ?? [])].sort()) {
    if (name === "effect" || name.startsWith("@effect/")) dependencies[name] = "catalog:";
    else if (name === "hast" || name === "mdast")
      dependencies[`@types/${name}`] = versionOf(dir, `@types/${name}`) ?? "*";
    else dependencies[name] = versionOf(dir, name) ?? "*";
  }
  write(
    `${dir}/package.json`,
    `${JSON.stringify(
      {
        name: own.manifest.name,
        version: own.manifest.version ?? tag?.slice(1), // T3's files read it
        private: true,
        license: "MIT",
        repository: "https://github.com/pingdotgg/t3code",
        type: "module",
        exports: dir.startsWith("apps/") ? { "./*": "./src/*.ts" } : own.manifest.exports,
        dependencies,
      },
      null,
      2,
    )}\n`,
  );
}

const lines = [...files].reduce((n, f) => n + read(f).split("\n").length - 1, 0);
write(
  "TAKEN.json",
  `${JSON.stringify(
    {
      from: "https://github.com/pingdotgg/t3code",
      release: tag,
      commit,
      effect: catalog.get("effect"),
      files: files.size,
      lines,
    },
    null,
    2,
  )}\n`,
);
console.log(
  `${tag} (${commit.slice(0, 10)}): ${files.size} files, ${lines} lines; now run pnpm install`,
);

const patches = path.join(here, "patches");
for (const p of (fs.existsSync(patches) ? fs.readdirSync(patches) : [])
  .filter((n) => n.endsWith(".patch"))
  .sort()) {
  execFileSync("git", ["apply", "--directory=vendor/t3code", path.join(patches, p)], {
    cwd: path.join(here, "../.."),
    stdio: "inherit",
  });
  console.log(`patched: ${p}`);
}
