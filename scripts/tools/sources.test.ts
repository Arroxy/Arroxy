import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, expect, it, vi } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { publishedParts } from "./published.ts";
import {
  btbnItems,
  buildsOf,
  checkParts,
  fetchCommit,
  isCopyleft,
  packSource,
  type GitItem,
  type SourceItem,
  type SourcePin,
  withSources,
} from "./sources.ts";

// Hand-written, modeled on the scripts in BtbN/FFmpeg-Builds' scripts.d at
// autobuild-2026-10-31-12-59: a plain pin, a script with a second
// repository and a mirror each, submodule updates with and without
// paths, a tag, a Subversion revision, a repository two scripts pin alike,
// a cargo build and a download step of its own.
const btbnFixture = () => {
  const dir = tempFolder("btbn");
  const scripts: Record<string, string> = {
    "50-x264.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://code.videolan.org/videolan/x264.git"\nSCRIPT_COMMIT="${"a".repeat(40)}"\n\nffbuild_enabled() {\n    return 0\n}\n`,
    "20-libiconv.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://git.savannah.gnu.org/git/libiconv.git"\nSCRIPT_MIRROR="git://git.git.savannah.gnu.org/libiconv.git"\nSCRIPT_COMMIT="${"b".repeat(40)}"\n\nSCRIPT_REPO2="https://git.savannah.gnu.org/git/gnulib.git"\nSCRIPT_MIRROR2="https://github.com/coreutils/gnulib.git"\nSCRIPT_COMMIT2="${"c".repeat(40)}"\n\nffbuild_dockerdl() {\n    echo "retry-tool sh -c \\"rm -rf iconv && git clone '$SCRIPT_MIRROR' iconv\\" && git -C iconv checkout \\"$SCRIPT_COMMIT\\""\n}\n`,
    "50-libcurl/40-nghttp3.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/ngtcp2/nghttp3.git"\nSCRIPT_COMMIT="${"d".repeat(40)}"\n\nffbuild_dockerdl() {\n    default_dl .\n    echo "git submodule update --init --recursive --depth=1 lib/sfparse"\n}\n`,
    "50-libjxl/50-libjxl.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/libjxl/libjxl.git"\nSCRIPT_COMMIT="${"e".repeat(40)}"\n\nffbuild_dockerdl() {\n    default_dl .\n    echo "git submodule update --init --recursive --depth 1 --recommend-shallow third_party/highway"\n}\n`,
    "50-zimg.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/sekrit-twc/zimg.git"\nSCRIPT_COMMIT="${"f".repeat(40)}"\n\nffbuild_dockerdl() {\n    default_dl .\n    echo "git submodule update --init --recursive --depth=1"\n}\n`,
    "25-openssl.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/openssl/openssl.git"\nSCRIPT_COMMIT="openssl-3.6.5"\nSCRIPT_TAGFILTER="openssl-3.6.*"\n`,
    "50-xvid.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://svn.xvid.org/trunk/xvidcore"\nSCRIPT_REV="2204"\n\nffbuild_dockerdl() {\n    echo "retry-tool sh -c \\"rm -rf xvid && svn --non-interactive checkout '\${SCRIPT_REPO}@\${SCRIPT_REV}' xvid\\" && cd xvid"\n}\n`,
    "45-fonts/50-freetype.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://code.videolan.org/videolan/x264.git"\nSCRIPT_COMMIT="${"a".repeat(40)}"\n`,
    "50-rav1e.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/xiph/rav1e.git"\nSCRIPT_COMMIT="${"1".repeat(40)}"\n\nffbuild_dockerbuild() {\n    cargo update cc\n}\n`,
    "50-libopus.sh": `#!/bin/bash\n\nSCRIPT_REPO="https://github.com/xiph/opus.git"\nSCRIPT_COMMIT="${"2".repeat(40)}"\n\nffbuild_dockerdl() {\n    default_dl .\n    echo "./autogen.sh"\n}\n`,
    "15-base.sh": `#!/bin/bash\n\nffbuild_dockerdl() {\n    return 0\n}\n`,
  };
  for (const [name, text] of Object.entries(scripts)) {
    fs.mkdirSync(path.dirname(path.join(dir, "scripts.d", name)), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts.d", name), text);
  }
  return dir;
};

it("pins each repository a BtbN script pins to a commit, once, with the submodules its download fetches, and leaves the rest to pinning by hand", () => {
  const { items, byHand } = btbnItems(btbnFixture(), ["linux-x64"]);
  const linux = ["linux-x64"];
  expect(items).toEqual([
    {
      git: "https://git.savannah.gnu.org/git/libiconv.git",
      commit: "b".repeat(40),
      path: "libiconv",
      platforms: linux,
    },
    {
      git: "https://github.com/coreutils/gnulib.git",
      commit: "c".repeat(40),
      path: "libiconv-2",
      platforms: linux,
    },
    {
      git: "https://code.videolan.org/videolan/x264.git",
      commit: "a".repeat(40),
      path: "freetype",
      platforms: linux,
    },
    {
      git: "https://github.com/ngtcp2/nghttp3.git",
      commit: "d".repeat(40),
      path: "nghttp3",
      submodules: ["lib/sfparse"],
      platforms: linux,
    },
    {
      git: "https://github.com/libjxl/libjxl.git",
      commit: "e".repeat(40),
      path: "libjxl",
      submodules: ["third_party/highway"],
      platforms: linux,
    },
    {
      git: "https://github.com/xiph/opus.git",
      commit: "2".repeat(40),
      path: "libopus",
      platforms: linux,
    },
    {
      git: "https://github.com/xiph/rav1e.git",
      commit: "1".repeat(40),
      path: "rav1e",
      platforms: linux,
    },
    {
      git: "https://github.com/sekrit-twc/zimg.git",
      commit: "f".repeat(40),
      path: "zimg",
      submodules: true,
      platforms: linux,
    },
  ]);
  expect(byHand).toEqual([
    "25-openssl.sh: https://github.com/openssl/openssl.git at tag openssl-3.6.5",
    '50-libopus.sh: its download also runs echo "./autogen.sh"',
    "50-rav1e.sh: its build runs cargo update cc",
    "50-xvid.sh: Subversion https://svn.xvid.org/trunk/xvidcore at revision 2204",
  ]);
});

const gitIn = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
const commit = (repo: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  }
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-q", "-m", "change");
  return gitIn(repo, "rev-parse", "HEAD");
};

// A library repository with a submodule its .gitmodules names relative to
// it and a .gitattributes that would have `git archive` leave out its tests
// and fill in its version header, pinned at its first commit, which a later
// one changes; a tarball; and a crate as crates.io serves one.
const upstream = () => {
  const dir = tempFolder("upstream");
  const sub = path.join(dir, "sub");
  const lib = path.join(dir, "lib");
  for (const r of [sub, lib]) {
    fs.mkdirSync(r);
    gitIn(r, "init", "-q");
  }
  const subCommit = commit(sub, { "sub.c": "sub at its pin\n" });
  commit(sub, { "sub.c": "sub after its pin\n" });
  fs.writeFileSync(
    path.join(lib, ".gitmodules"),
    '[submodule "s"]\n\tpath = third_party/sub\n\turl = ../sub\n',
  );
  fs.writeFileSync(path.join(lib, "lib.c"), "lib at its pin\n");
  fs.writeFileSync(
    path.join(lib, ".gitattributes"),
    "tests/ export-ignore\nversion.h export-subst\n",
  );
  fs.mkdirSync(path.join(lib, "tests"));
  fs.writeFileSync(path.join(lib, "tests", "test.c"), "a test\n");
  fs.writeFileSync(path.join(lib, "version.h"), '#define COMMIT "$Format:%H$"\n');
  gitIn(lib, "add", ".");
  // A gitlink alone, with no checkout of the submodule beside it.
  gitIn(lib, "update-index", "--add", "--cacheinfo", `160000,${subCommit},third_party/sub`);
  gitIn(lib, "commit", "-q", "-m", "pin");
  const libCommit = gitIn(lib, "rev-parse", "HEAD");
  commit(lib, { "lib.c": "lib after its pin\n" });
  const tarball = Buffer.from("a release tarball");
  fs.writeFileSync(path.join(dir, "model.tar.gz"), tarball);
  const tarballSha256 = crypto.createHash("sha256").update(tarball).digest("hex");
  const crate = Buffer.from("a crate");
  fs.writeFileSync(path.join(dir, "demo-1.2.0.crate"), crate);
  const crateSha256 = crypto.createHash("sha256").update(crate).digest("hex");
  const plainGitItem: GitItem = { git: pathToFileURL(lib).href, commit: libCommit, path: "lib" };
  const gitItem: GitItem = { ...plainGitItem, submodules: true };
  const tarballItem: SourceItem = {
    url: "https://downloads.example.test/model.tar.gz",
    sha256: tarballSha256,
    path: "model.tar.gz",
    platforms: ["darwin-arm64"],
    note: "The model the build downloads.",
    bestMatch: "the build records no version; this is the one released that day.",
  };
  const crateItem: SourceItem = { crates: [`demo 1.2.0 ${crateSha256}`], path: "crates" };
  const pin: SourcePin = {
    note: "Built by the recipe in lib's build/ folder.",
    items: [gitItem, tarballItem, crateItem],
  };
  return {
    dir,
    lib,
    libCommit,
    subCommit,
    tarballSha256,
    crateSha256,
    pin,
    plainGitItem,
    tarballItem,
    crateItem,
  };
};

const only = (...items: ReadonlyArray<SourceItem>): SourcePin => ({
  note: "Built by the recipe in lib's build/ folder.",
  items,
});

// Packing only reads the upstream, so the tests share one: its repositories
// cost a dozen git processes to make.
let shared: ReturnType<typeof upstream>;
beforeAll(() => {
  shared = upstream();
});

const pack = (
  dir: string,
  pin: SourcePin,
  out = tempFolder("out"),
  published: ReadonlyArray<string> = [],
) =>
  packSource({
    tool: "tool",
    version: "1.0",
    licence: "GPL-3.0-or-later",
    pin,
    builds: {
      "darwin-arm64": {
        archive: "tool-1.0-darwin-arm64.tar.br",
        assets: ["https://example.test/tool.zip"],
        added: { "plugins/own": "packages/own" },
      },
    },
    recipe: "Arroxy repacks each build with scripts/tools/build.ts.",
    work: tempFolder("work"),
    out,
    published: publishedParts(published),
    // As the mirror would serve it: the file of that name in `dir`.
    download: async (url, to) => fs.copyFileSync(path.join(dir, path.basename(url)), to),
  });

// Unpacks with the system's tar from inside the folder, by relative paths:
// Git for Windows' GNU tar takes a path with a drive letter for a remote
// host, which Windows' own bsdtar doesn't.
const untar = (archive: string, into: string) =>
  execFileSync("tar", ["-xf", path.relative(into, archive)], { cwd: into });
const unpack = (tar: string) => {
  const into = tempFolder("unpacked");
  untar(tar, into);
  for (const part of fs
    .readdirSync(into)
    .filter((n) => /\.tar(?:\.gz)?$/.test(n) && n !== "model.tar.gz"))
    untar(path.join(into, part), into);
  return into;
};

// The paragraph SOURCES.txt gives the part packed as `file`: its name's
// line and the indented lines under it.
const partOf = (sources: string, file: string) => {
  const lines = sources.split("\n");
  const at = lines.indexOf(file);
  expect(at, `SOURCES.txt names ${file}`).toBeGreaterThan(-1);
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => !l.startsWith(" "));
  return rest.slice(0, end === -1 ? undefined : end).join("\n");
};

it("packs each part at its pin, a repository with its submodules unpacking into it, a tarball and each crate as they are, and says in SOURCES.txt where each came from, which builds it is the source of, with any note on it, and why one is only the closest found", async () => {
  const { dir, lib, libCommit, subCommit, tarballSha256, crateSha256, pin } = shared;
  const out = tempFolder("out");
  const packed = await pack(dir, pin, out);
  expect(packed.name).toMatch(/^tool-1\.0-source-[0-9a-f]{16}\.tar$/);
  expect(fs.readdirSync(out)).toEqual([packed.name]);
  const tar = path.join(out, packed.name);
  expect(packed.size).toBe(fs.statSync(tar).size);
  expect(packed.sha256).toBe(
    crypto.createHash("sha256").update(fs.readFileSync(tar)).digest("hex"),
  );

  const into = unpack(tar);
  expect(fs.readFileSync(path.join(into, "lib", "lib.c"), "utf8")).toBe("lib at its pin\n");
  expect(fs.readFileSync(path.join(into, "lib", "third_party", "sub", "sub.c"), "utf8")).toBe(
    "sub at its pin\n",
  );
  expect(fs.readFileSync(path.join(into, "model.tar.gz"), "utf8")).toBe("a release tarball");
  expect(fs.readFileSync(path.join(into, "crates", "demo-1.2.0.crate"), "utf8")).toBe("a crate");
  const sources = fs.readFileSync(path.join(into, "SOURCES.txt"), "utf8");
  for (const said of [
    "tool 1.0",
    "GPL-3.0-or-later",
    "Built by the recipe in lib's build/ folder.",
    "tool-1.0-darwin-arm64.tar.br",
    "https://example.test/tool.zip",
    "plugins/own",
    "packages/own",
    "scripts/tools/build.ts",
  ])
    expect(sources).toContain(said);
  const libPart = partOf(sources, "lib.tar.gz");
  for (const fact of [pathToFileURL(lib).href, libCommit, "every build"])
    expect(libPart).toContain(fact);
  const subPart = partOf(sources, "lib+third_party+sub.tar.gz");
  for (const fact of [
    pathToFileURL(path.join(path.dirname(lib), "sub")).href,
    subCommit,
    "third_party/sub",
    "lib.tar.gz",
    "every build",
  ])
    expect(subPart).toContain(fact);
  const modelPart = partOf(sources, "model.tar.gz");
  for (const fact of [
    "https://downloads.example.test/model.tar.gz",
    tarballSha256,
    "darwin-arm64",
    "The model the build downloads.",
    "not the exact one: the build records no version; this is the one released that day.",
  ])
    expect(modelPart).toContain(fact);
  expect(modelPart).not.toContain("every build");
  const cratesPart = partOf(sources, "crates.tar");
  for (const fact of [
    "https://static.crates.io/crates/<name>/<name>-<version>.crate",
    `demo-1.2.0.crate ${crateSha256}`,
    "every build",
  ])
    expect(cratesPart).toContain(fact);
  expect(libPart + subPart + cratesPart).not.toContain("not the exact one");
});

it("takes the parts a published source file holds just as pinned from there, once upstream is gone, to the same bytes, and any other from upstream", async () => {
  const { dir, lib, pin, plainGitItem } = upstream();
  const out = tempFolder("out");
  const first = await pack(dir, pin, out);
  const served = [path.join(out, first.name)];
  for (const gone of ["sub", "model.tar.gz", "demo-1.2.0.crate"])
    fs.renameSync(path.join(dir, gone), path.join(dir, `${gone}.gone`));
  const away = `${lib}.gone`;
  fs.renameSync(lib, away);
  expect((await pack(dir, pin, undefined, served)).sha256).toBe(first.sha256);

  // The same commit, without its submodules: another part.
  fs.renameSync(away, lib);
  const fewer = { ...pin, items: [plainGitItem, ...pin.items.slice(1)] };
  const again = tempFolder("out");
  const { name } = await pack(dir, fewer, again, served);
  const into = unpack(path.join(again, name));
  expect(fs.readFileSync(path.join(into, "lib", "lib.c"), "utf8")).toBe("lib at its pin\n");
  expect(fs.readdirSync(into)).not.toContain("lib+third_party+sub.tar.gz");
  expect(fs.readFileSync(path.join(into, "model.tar.gz"), "utf8")).toBe("a release tarball");
});

it("packs a repository's files as its commit holds them, whatever its .gitattributes say about export", async () => {
  const { dir, lib, pin } = shared;
  const out = tempFolder("out");
  const into = unpack(path.join(out, (await pack(dir, pin, out)).name));
  expect(fs.readFileSync(path.join(into, "lib", "tests", "test.c"), "utf8")).toBe("a test\n");
  expect(fs.readFileSync(path.join(into, "lib", "version.h"), "utf8")).toBe(
    gitIn(lib, "show", "HEAD~1:version.h") + "\n",
  );
});

// Protocol 0 sends a commit by its id only where the server allows it,
// as some servers still don't.
it("packs a commit from a server that sends only its branches' tips", async () => {
  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", "protocol.version");
  vi.stubEnv("GIT_CONFIG_VALUE_0", "0");
  try {
    const { dir, plainGitItem } = shared;
    const out = tempFolder("out");
    const into = unpack(path.join(out, (await pack(dir, only(plainGitItem), out)).name));
    expect(fs.readFileSync(path.join(into, "lib", "lib.c"), "utf8")).toBe("lib at its pin\n");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("packs only the paths a repository part names, and says so", async () => {
  const { dir, plainGitItem } = shared;
  const out = tempFolder("out");
  const into = unpack(
    path.join(out, (await pack(dir, only({ ...plainGitItem, paths: [".gitmodules"] }), out)).name),
  );
  expect(fs.readdirSync(path.join(into, "lib"))).toEqual([".gitmodules"]);
  expect(fs.readFileSync(path.join(into, "SOURCES.txt"), "utf8")).toContain(", only .gitmodules\n");
});

// Listens on 127.0.0.1 and runs `svnserve -i <args>` for each connection,
// as inetd would, printing its port.  It runs in a process of its own: the
// packing waits on svn synchronously, which would stall a server in the
// test's own process.
const inetd = `
const net = require("node:net"), { spawn } = require("node:child_process");
const server = net.createServer((client) => {
  const serve = spawn("svnserve", ["-i", ...process.argv.slice(1)]);
  client.pipe(serve.stdin);
  serve.stdout.pipe(client);
  client.on("error", () => serve.kill());
  serve.on("exit", () => client.end());
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
`;

// A Subversion repository whose trunk holds lib.c, pinned at revision 1,
// which revision 2 changes, served on 127.0.0.1 (`inetd`) as svn.xvid.org
// serves xvidcore: every client must log in, and `anonymous` with no
// password may read.
const svnServer = async () => {
  const dir = tempFolder("svn");
  const repo = path.join(dir, "repo");
  const tree = path.join(dir, "tree");
  execFileSync("svnadmin", ["create", repo]);
  fs.mkdirSync(path.join(tree, "trunk"), { recursive: true });
  fs.writeFileSync(path.join(tree, "trunk", "lib.c"), "lib at its pin\n");
  execFileSync("svn", ["import", "-q", "-m", "pin", tree, pathToFileURL(repo).href]);
  const work = path.join(dir, "work");
  execFileSync("svn", ["checkout", "-q", `${pathToFileURL(repo).href}/trunk`, work]);
  fs.writeFileSync(path.join(work, "lib.c"), "lib after its pin\n");
  execFileSync("svn", ["commit", "-q", "-m", "after", work]);
  fs.writeFileSync(path.join(dir, "passwd"), "[users]\nanonymous = \n");
  fs.writeFileSync(
    path.join(dir, "svnserve.conf"),
    `[general]\nanon-access = none\nauth-access = read\npassword-db = ${path.join(dir, "passwd")}\n`,
  );
  const server = spawn(
    process.execPath,
    ["-e", inetd, "--", "-r", repo, "--config-file", path.join(dir, "svnserve.conf")],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  // A child that dies before it listens fails the test now, not at its limit.
  const exited = once(server, "exit").then(() => {
    throw new Error("the svn server's process ended");
  });
  const [port] = (await Promise.race([once(server.stdout, "data"), exited])) as [Buffer];
  return {
    dir,
    url: `svn://127.0.0.1:${port.toString().trim()}/trunk`,
    close: async () => {
      server.kill();
      await exited.catch(() => {});
    },
  };
};

// Subversion parts are packed only where build.ts runs, on Linux, whose CI
// runners install svn (scripts/ci-prepare.sh).
it.skipIf(process.platform !== "linux")(
  "packs a Subversion part at its pinned revision from a server that asks every client for a login",
  async () => {
    const server = await svnServer();
    try {
      const out = tempFolder("out");
      const into = unpack(
        path.join(
          out,
          (await pack(server.dir, only({ svn: server.url, rev: "1", path: "lib" }), out)).name,
        ),
      );
      expect(fs.readFileSync(path.join(into, "lib", "lib.c"), "utf8")).toBe("lib at its pin\n");
      expect(partOf(fs.readFileSync(path.join(into, "SOURCES.txt"), "utf8"), "lib.tar")).toContain(
        `Subversion ${server.url}, revision 1`,
      );
    } finally {
      await server.close();
    }
  },
);

// Subversion rows only where build.ts runs, on Linux (as above).
it("checks each part a source would fetch and names every one that can't be: a repository no server has, a tarball and a crate the site lacks, and a Subversion revision its server lacks", async () => {
  const { dir, plainGitItem, tarballItem, crateItem } = shared;
  const linux = process.platform === "linux";
  const server = linux ? await svnServer() : undefined;
  try {
    const gone = `demo 9.9.9 ${"0".repeat(64)}`;
    const said = await checkParts({
      tool: "tool",
      pin: only(
        plainGitItem,
        { git: pathToFileURL(path.join(dir, "gone")).href, commit: "a".repeat(40), path: "gone" },
        tarballItem,
        { ...tarballItem, url: "https://downloads.example.test/gone.tar.gz", path: "gone.tar.gz" },
        { ...crateItem, crates: [...crateItem.crates, gone] },
        ...(server === undefined
          ? []
          : [
              { svn: server.url, rev: "1", path: "svn-at-pin" },
              { svn: server.url, rev: "9", path: "svn-gone" },
            ]),
      ),
      // As the site would answer: the file of that name in `dir`, or none.
      reach: async (url) => {
        if (!fs.existsSync(path.join(dir, path.basename(url)))) throw new Error("HTTP 404");
      },
    }).then(
      () => "",
      (e: Error) => e.message,
    );
    const named = said
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(":")[0]);
    expect(named).toEqual([
      "gone",
      "gone.tar.gz",
      "crates",
      ...(server === undefined ? [] : ["svn-gone"]),
    ]);
    expect(said).toContain(gone);
  } finally {
    await server?.close();
  }
});

// A git server on 127.0.0.1 that misbehaves, in a process of its own since
// a fetch waits synchronously: `silent` answers no request, `trickle`
// answers each with a byte every 200 ms and never ends.  It ends itself
// after 20 s, so a fetch it holds with no limit fails too, only later.
const misbehaving = `
const server = require("node:http").createServer((req, res) => {
  if (process.argv[1] !== "trickle") return;
  res.writeHead(200, { "content-type": "text/plain" });
  const drip = setInterval(() => res.write("#"), 200);
  res.on("close", () => clearInterval(drip));
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
setTimeout(() => process.exit(0), 20_000);
`;

// A hung fetch would hold a tools publish, as a stalled svn server did.
// Fetches run only where build.ts runs, on Linux; a Mac's git behaves alike.
it.skipIf(process.platform === "win32").each([
  {
    case: "sends nothing for its stall limit",
    mode: "silent",
    limits: { stallSeconds: 1, callMs: 60_000 },
    error: /less than a byte a second for 1 s/,
  },
  {
    case: "keeps on sending past its call limit",
    mode: "trickle",
    limits: { stallSeconds: 30, callMs: 500 },
    error: /the fetch ran past 0.5 s/,
  },
])(
  "stops fetching from a git server that $case, and fetches no more",
  async ({ mode, limits, error }) => {
    const server = spawn(process.execPath, ["-e", misbehaving, mode], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const [port] = (await once(server.stdout, "data")) as [Buffer];
      const logged: Array<string> = [];
      expect(() =>
        fetchCommit(
          tempFolder("work"),
          `http://127.0.0.1:${port.toString().trim()}/lib.git`,
          "a".repeat(40),
          (line) => logged.push(line),
          { ...limits, rounds: 1, pauseMs: 0 },
        ),
      ).toThrow(error);
      expect(logged.join("\n")).not.toContain("fetching all of it");
    } finally {
      server.kill();
    }
  },
);

// A source file is published once under its name, so the machine that
// packs it, its git config included, mustn't change a byte.
it("packs the same pins to the same bytes, whatever the machine's git config says about line endings and modes", async () => {
  const { dir, plainGitItem } = shared;
  const first = (await pack(dir, only(plainGitItem))).sha256;
  vi.stubEnv("GIT_CONFIG_COUNT", "3");
  vi.stubEnv("GIT_CONFIG_KEY_0", "core.autocrlf");
  vi.stubEnv("GIT_CONFIG_VALUE_0", "true");
  vi.stubEnv("GIT_CONFIG_KEY_1", "core.eol");
  vi.stubEnv("GIT_CONFIG_VALUE_1", "crlf");
  vi.stubEnv("GIT_CONFIG_KEY_2", "tar.umask");
  vi.stubEnv("GIT_CONFIG_VALUE_2", "0077");
  try {
    expect((await pack(dir, only(plainGitItem))).sha256).toBe(first);
  } finally {
    vi.unstubAllEnvs();
  }
});

// Each pins only the wrong part, so no repository is fetched to get there;
// the crate has a tarball before it, which is no source either once it is
// refused.
it.each([
  {
    case: "a tarball that isn't the one pinned",
    spoil: ({ tarballItem }: typeof shared): SourcePin =>
      only({ ...tarballItem, sha256: "0".repeat(64) }),
    error: "pinned 0000",
  },
  {
    case: "a crate that isn't the one pinned",
    spoil: ({ tarballItem, crateItem }: typeof shared): SourcePin =>
      only(tarballItem, { ...crateItem, crates: [`demo 1.2.0 ${"0".repeat(64)}`] }),
    error: "pinned 0000",
  },
  {
    case: "a repository pinned to no full commit",
    spoil: ({ plainGitItem }: typeof shared): SourcePin =>
      only({ ...plainGitItem, commit: "TODO" }),
    error: "not a full commit",
  },
  {
    case: "a part named SOURCES.txt",
    spoil: ({ tarballItem }: typeof shared): SourcePin =>
      only({ ...tarballItem, path: "SOURCES.txt" }),
    error: "SOURCES.txt",
  },
])("refuses $case, writing no source", async ({ spoil, error }) => {
  const out = tempFolder("out");
  await expect(pack(shared.dir, spoil(shared), out)).rejects.toThrow(error);
  expect(fs.readdirSync(out)).toEqual([]);
});

it("packs a script of Arroxy's own from its folder, and names the one archive all its platforms share once", async () => {
  const own = tempFolder("own");
  fs.mkdirSync(path.join(own, "src"));
  fs.writeFileSync(path.join(own, "src", "minter.ts"), "export {};\n");
  fs.writeFileSync(path.join(own, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const out = tempFolder("out");
  const packed = await packSource({
    tool: "minter",
    version: "1.0-1",
    licence: "AGPL-3.0-or-later",
    pin: { note: "Arroxy's own minter.", items: [] },
    builds: {
      "linux-x64": { archive: "minter-1.0-1-any.tar.br", assets: [], added: {} },
      "darwin-arm64": { archive: "minter-1.0-1-any.tar.br", assets: [], added: {} },
    },
    recipe: "Arroxy builds it with scripts/tools/build.ts.",
    own: { folder: own, what: "Arroxy's package packages/minter" },
    work: tempFolder("work"),
    out,
    download: async () => {
      throw new Error("nothing to download");
    },
  });
  const into = unpack(path.join(out, packed.name));
  expect(fs.readFileSync(path.join(into, "minter", "src", "minter.ts"), "utf8")).toBe(
    "export {};\n",
  );
  expect(fs.readFileSync(path.join(into, "minter", "pnpm-lock.yaml"), "utf8")).toBe(
    "lockfileVersion: '9.0'\n",
  );
  const sources = fs.readFileSync(path.join(into, "SOURCES.txt"), "utf8");
  expect(sources).toContain(
    "  linux-x64, darwin-arm64: minter-1.0-1-any.tar.br, built from the parts below\n",
  );
  expect(sources.split("minter-1.0-1-any.tar.br")).toHaveLength(2);
  expect(partOf(sources, "minter.tar")).toContain("Arroxy's package packages/minter");
});

// pins.json names licences by SPDX id, whose case SPDX leaves free.
it.each([
  ["GPL-3.0-or-later", true],
  ["LGPL-2.1-or-later", true],
  ["agpl-3.0-or-later", true],
  ["MPL-2.0", true],
  ["MIT", false],
  ["Apache-2.0 OR MIT", false],
])("takes %s as copyleft: %s", (licence, copyleft) => {
  expect(isCopyleft(licence)).toBe(copyleft);
});

// build.ts builds only the platforms --platforms names, yet the source file
// is one per version, so its SOURCES.txt names every build the pins have.
it("names every build a tool's pins have, each archive repacked from its assets, a commit's by its repository, commit and paths, with Arroxy's added files, in the same order however the pins are written", () => {
  const linux = { assets: [{ url: "https://example.test/linux.zip", sha256: "1" }] };
  const mac = { assets: [{ url: "https://example.test/mac.zip", sha256: "2" }] };
  const archiveOf = (platform: string) => `tool-1.0-${platform}-0123456789abcdef.tar.br`;
  expect(Object.keys(buildsOf({ "linux-x64": linux, "darwin-arm64": mac }, archiveOf))).toEqual(
    Object.keys(buildsOf({ "darwin-arm64": mac, "linux-x64": linux }, archiveOf)),
  );
  expect(
    buildsOf(
      {
        "linux-x64": { assets: [{ url: "https://example.test/linux.zip", sha256: "1" }] },
        "darwin-arm64": {
          assets: [
            { url: "https://example.test/mac.zip", sha256: "2" },
            {
              git: "https://example.test/pkg.git",
              commit: "a".repeat(40),
              paths: ["pkg", "LICENSE"],
              into: "lib",
            },
          ],
          add: { "plugins/own": "packages/own" },
        },
      },
      archiveOf,
    ),
  ).toEqual({
    "linux-x64": {
      archive: "tool-1.0-linux-x64-0123456789abcdef.tar.br",
      assets: ["https://example.test/linux.zip"],
      added: {},
    },
    "darwin-arm64": {
      archive: "tool-1.0-darwin-arm64-0123456789abcdef.tar.br",
      assets: [
        "https://example.test/mac.zip",
        `git repository https://example.test/pkg.git, commit ${"a".repeat(40)}, only pkg, LICENSE`,
      ],
      added: { "plugins/own": "packages/own" },
    },
  });
});

const sourceItem = {
  url: "https://example.test/a.tar.xz",
  sha256: "a".repeat(64),
  path: "a.tar.xz",
};

it("a tool's source joins its pin for the version pinned", () => {
  expect(
    withSources(
      { ffmpeg: { version: "8.1" } },
      { ffmpeg: { version: "8.1", note: "n", items: [sourceItem] } },
    ),
  ).toEqual({ ffmpeg: { version: "8.1", source: { note: "n", items: [sourceItem] } } });
});

it.each([
  { case: "a version the pins don't pin", tool: "ffmpeg", version: "7.0", pin: {} },
  { case: "a tool the pins don't pin", tool: "aria2", version: "1.37.0", pin: {} },
  {
    case: "a tool whose pin holds a source of its own",
    tool: "ffmpeg",
    version: "8.1",
    pin: { source: { note: "inline", items: [] } },
  },
])(
  "a tool's source for $case is refused, so no source packs as another build's or goes unseen",
  ({ tool, version, pin }) => {
    expect(() =>
      withSources(
        { ffmpeg: { version: "8.1", ...pin } },
        { [tool]: { version, note: "n", items: [sourceItem] } },
      ),
    ).toThrow(/the (pins|sources)/);
  },
);
