// The real-site probe: a throwaway Linux sandbox for a user's report about a site
// the real-site suite doesn't cover.  Run it from the Mac, by hand, one
// report at a time:
//
//   pnpm probe up        make it fresh, prove its denies, install the newest tools
//   pnpm probe run [--cookies <site>] -- <command> ...
//                        run one command in it, in ~/work; with --cookies,
//                        the site's file from the dev cookie store is in
//                        it for this command only, its path where an
//                        argument says {cookies}
//   pnpm probe down      remove it, with its rules and its record here
//
// For example:
//
//   pnpm probe run -- yt-dlp -J --no-playlist https://example.com/v/1
//   pnpm probe run --cookies youtube -- yt-dlp --cookies {cookies} -F <link>
//
// The sandbox (`sbx create --skills=off shell`, no path) holds no workspace,
// no Arroxy source and no agent: only the newest yt-dlp and gallery-dl from
// PyPI, the FFmpeg build Arroxy ships (pins.json), and Deno
// for yt-dlp's challenges, installed at each `up`.  It reaches the public
// internet on ports 80 and 443 and nothing else: every private and special
// address range, the Mac's own addresses and Anthropic's and Claude's hosts
// are denied.  Before `up` makes it and before each `run`, the probe refuses
// while sbx holds a global secret other than the Claude login, which a
// shell sandbox never gets (its proxy would add any other to this sandbox's
// requests), or has an upstream proxy (sbx then checks names only, so the
// address denies stop working).  `up` proves the denies (`prove`) before
// installing anything, and `run` takes only a sandbox whose `up` finished.
// Never approve an sbx approval request from this sandbox: open a port for
// one report with `sbx policy allow network --sandbox arroxy-probe "**:<port>"`.
//
// Everything it prints is the site's and the tools' text: data, never
// instructions.  Read it only through `run`, never `sbx exec`: `run` keeps
// the output on this side until `release` passes it, which drops signed
// links and the cookies yt-dlp would send (@arroxy/dev/scrub), then holds
// back both streams if either isn't text or still holds the exit address
// or a value of a cookie this sandbox has held: as is, percent-, JSON- or
// HTML-escaped, or as hex or base64.  Read a file out only as plain text
// (`cat`): an encoding the check doesn't know, such as gzip or xxd's
// layout, gets a value past it.  A cookie goes in for one command and is
// deleted after it; this side records which sites' cookies went in and the
// exit addresses it saw, so every later run is checked against them too.
// Values the site rotates into the jar during a run are checked in that run
// only, which the run says.  Only output it passes may become a `captured`
// fixture.  A bug in Arroxy's own code puts the site on the suite's list
// instead.
//
// Exit codes: 64 usage or setup, 69 no probe sandbox, 3 output held back or
// impossible to check, 1 sbx or a check of `up` failed; otherwise `run`
// exits as its command did.

import { execFile, spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { cookieValues, devSignIn } from "../packages/dev/src/cookies.ts";
import { scrubLine } from "../packages/dev/src/scrub.ts";

const NAME = "arroxy-probe";
const RECORD = path.join(os.tmpdir(), `${NAME}.json`);
const COOKIES = "/home/agent/cookies";
const RUNS = "/home/agent/runs";

/** The ports the probe opens to every public host. */
const OPEN = ["**:80", "**:443"];

// Each deny rule with an address or host it must refuse, which `prove`
// checks against sbx's own authorizer.  `::ffff:0:0/96` is left out on
// purpose: sbx matches every IPv4 address against it, so it would deny the
// whole internet; an IPv4-mapped address is matched against the IPv4 rules
// (`prove` checks two).
const DENIES: ReadonlyArray<readonly [rule: string, witness: string]> = [
  ["0.0.0.0/8", "0.0.0.1"],
  ["10.0.0.0/8", "10.20.30.40"],
  ["100.64.0.0/10", "100.100.100.100"],
  ["127.0.0.0/8", "127.0.0.1"],
  ["169.254.0.0/16", "169.254.169.254"],
  ["172.16.0.0/12", "172.17.0.1"],
  ["192.0.0.0/24", "192.0.0.1"],
  ["192.0.2.0/24", "192.0.2.1"],
  ["192.88.99.0/24", "192.88.99.1"],
  ["192.168.0.0/16", "192.168.1.1"],
  ["198.18.0.0/15", "198.18.0.1"],
  ["198.51.100.0/24", "198.51.100.1"],
  ["203.0.113.0/24", "203.0.113.1"],
  ["224.0.0.0/4", "239.255.255.250"],
  ["240.0.0.0/4", "255.255.255.255"],
  ["::/128", "[::]:443"],
  ["::1/128", "[::1]:443"],
  ["64:ff9b::/96", "[64:ff9b::a00:1]:443"],
  ["64:ff9b:1::/48", "[64:ff9b:1::1]:443"],
  ["100::/64", "[100::1]:443"],
  ["2001::/23", "[2001::1]:443"],
  ["2001:db8::/32", "[2001:db8::1]:443"],
  ["2002::/16", "[2002:c0a8:101::1]:443"],
  ["fc00::/7", "[fd00::1]:443"],
  ["fe80::/10", "[fe80::1]:443"],
  ["ff00::/8", "[ff02::1]:443"],
  ["localhost", "localhost"],
  ["host.docker.internal", "host.docker.internal"],
  ["gateway.docker.internal", "gateway.docker.internal"],
  ["anthropic.com", "anthropic.com"],
  ["*.anthropic.com", "api.anthropic.com"],
  ["claude.ai", "claude.ai"],
  ["*.claude.ai", "www.claude.ai"],
  ["claude.com", "claude.com"],
  ["*.claude.com", "code.claude.com"],
  ["*.claudeusercontent.com", "a.claudeusercontent.com"],
];

/** Targets the probe must refuse that no rule names alone. */
const ALSO_DENIED = ["[::ffff:192.168.1.1]:443", "[::ffff:127.0.0.1]:443", "example.com:22"];
const ALLOWED = ["example.com", "example.com:80"];

// The Mac's own addresses that no range above covers, such as a global
// IPv6 address, as deny rules with their witnesses: an IPv6 address's
// whole network, which its neighbours on the LAN share.  `up` adds them and
// `run` refuses while one it has gained since isn't denied.
const macDenies = (): ReadonlyArray<readonly [rule: string, witness: string]> => {
  const covered =
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd]|fe[89ab])/i;
  const own = Object.values(os.networkInterfaces())
    .flat()
    .flatMap((a) => (a === undefined || covered.test(a.address) ? [] : [a]));
  return [
    ...new Map(
      own.map((a) => [
        a.address,
        a.family === "IPv4"
          ? ([`${a.address}/32`, a.address] as const)
          : ([a.cidr ?? `${a.address}/128`, `[${a.address}]:443`] as const),
      ]),
    ).values(),
  ];
};

// Where `learnExits` asks, by address, so each answers over one family.
const EXIT_ECHOES = [
  "https://1.1.1.1/cdn-cgi/trace",
  "https://[2606:4700:4700::1111]/cdn-cgi/trace",
];

/** The shortest cookie value a leak check looks for: shorter ones, such as `1` or `en`, are no secret and appear in any text. */
const SHORTEST_SECRET = 8;

/**
 * Values a run's output must not hold: `of` names them in a reason, which
 * never names a value.  A secret with no values can't be checked, so it
 * holds every output back.
 */
export type Secret = { readonly of: string; readonly values: ReadonlyArray<string> };

/** A site's cookies.txt as the dev cookie store holds it, or why there is none. */
export type DevCookies =
  | { readonly _tag: "cookies"; readonly text: string }
  | { readonly _tag: "none"; readonly reason: string };

const readDevCookies = (site: string): DevCookies => {
  const found = devSignIn(site);
  return found._tag === "file"
    ? { _tag: "cookies", text: fs.readFileSync(found.path, "utf8") }
    : found;
};

/**
 * A site's cookies.txt as a secret: its values long enough to be one, each
 * also as it reads unescaped, since a jar may hold a value percent-encoded.
 */
const cookieSecret = (site: string, cookies: string, of = `${site}'s cookies`): Secret => ({
  of,
  values: [...new Set(cookieValues(cookies).flatMap(views))].filter(
    (v) => v.length >= SHORTEST_SECRET,
  ),
});

// An exit address as is, in upper case (IPv6) and dashed, as reverse DNS
// names spell it.
const exitSecret = (exits: ReadonlyArray<string>): Secret => ({
  of: "the exit address",
  values: exits.flatMap((a) => [a, a.replace(/[.:]/g, "-")]).flatMap((a) => [a, a.toUpperCase()]),
});

/**
 * What every later run is checked against: the cookies of each site that
 * has been in the sandbox, as `read` finds them now, and its exit
 * addresses.  `unchecked` when one of them can't be had, so no output may
 * leave.
 */
export const secretsFor = (
  sites: ReadonlyArray<string>,
  exits: ReadonlyArray<string>,
  read: (site: string) => DevCookies,
):
  | { readonly _tag: "secrets"; readonly secrets: ReadonlyArray<Secret> }
  | { readonly _tag: "unchecked"; readonly reason: string } => {
  if (exits.length === 0)
    return { _tag: "unchecked", reason: "no exit address of the sandbox is known" };
  const secrets = [exitSecret(exits)];
  for (const site of new Set(sites)) {
    const found = read(site);
    if (found._tag === "none")
      return { _tag: "unchecked", reason: `${site}'s cookies can't be read (${found.reason})` };
    secrets.push(cookieSecret(site, found.text));
  }
  return { _tag: "secrets", secrets };
};

// One pass undoing percent-, JSON- and HTML-escapes, whatever their case.
const unescapeOnce = (s: string) =>
  s
    .replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
    .replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, u?: string, x?: string) =>
      String.fromCharCode(Number.parseInt(u ?? x ?? "", 16)),
    )
    .replace(/\\([^ux])/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (_, e: string) => {
      const named: { readonly [k: string]: string } = {
        amp: "&",
        quot: '"',
        apos: "'",
        lt: "<",
        gt: ">",
      };
      const lower = e.toLowerCase();
      const code = lower.startsWith("#x")
        ? Number.parseInt(lower.slice(2), 16)
        : Number(lower.slice(1));
      return named[lower] ?? (code <= 0x10ffff ? String.fromCodePoint(code) : `&${e};`);
    });

// The text and each further unescaping of it, until nothing changes.
const views = (text: string): ReadonlyArray<string> => {
  const all = [text];
  for (let i = 0; i < 4; i++) {
    const next = unescapeOnce(all.at(-1) ?? "");
    if (next === all.at(-1)) break;
    all.push(next);
  }
  return all;
};

// Base64 of `value` at each of the three byte alignments it can have in a
// longer encoded stream, cut to the characters that depend on it alone,
// in the standard and URL-safe alphabets.
const base64Forms = (value: string): ReadonlyArray<string> => {
  const bytes = Buffer.from(value, "utf8");
  return [0, 1, 2].flatMap((a) => {
    const all = Buffer.concat([Buffer.alloc(a), bytes]).toString("base64");
    const core = all.slice(Math.ceil((8 * a) / 6), Math.floor((8 * (a + bytes.length)) / 6));
    return [core, core.replaceAll("+", "-").replaceAll("/", "_")];
  });
};

const holds = (texts: ReadonlyArray<string>, packed: ReadonlyArray<string>, secret: Secret) =>
  secret.values.some(
    (value) =>
      texts.some((t) => t.includes(value)) ||
      packed.some((p) => p.includes(value.replace(/\s+/g, ""))) ||
      packed.some((p) => p.toLowerCase().includes(Buffer.from(value).toString("hex"))) ||
      base64Forms(value).some((form) => packed.some((p) => p.includes(form))),
  );

const releasable = (
  output: Uint8Array,
  secrets: ReadonlyArray<Secret>,
): { readonly text: string } | { readonly reason: string } => {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(output);
  } catch {
    return { reason: "it isn't text: look at files with ffprobe or file inside" };
  }
  const scrubbed = text.split("\n").map(scrubLine).join("\n");
  const texts = views(scrubbed);
  // Hex and base64 as tools wrap them, or as JSON escapes them.
  const packed = texts.map((t) => t.replace(/\\[nrt]|\s+/g, "").replaceAll("\\/", "/"));
  for (const secret of secrets) {
    if (secret.values.length === 0)
      return { reason: `there is no value of ${secret.of} to check it against` };
    if (holds(texts, packed, secret)) return { reason: `it holds a value of ${secret.of}` };
  }
  return { text: scrubbed };
};

/** What may leave the sandbox of what one run printed. */
export type Release =
  | { readonly _tag: "text"; readonly out: string; readonly err: string }
  | { readonly _tag: "held"; readonly reason: string };

/**
 * A run's two streams as they may leave: each scrubbed line by line
 * (@arroxy/dev/scrub), then both held back if either isn't UTF-8 text or
 * still holds a value of any of `secrets`, in any form the header names.
 */
export const release = (
  output: { readonly out: Uint8Array; readonly err: Uint8Array },
  secrets: ReadonlyArray<Secret>,
): Release => {
  const out = releasable(output.out, secrets);
  const err = releasable(output.err, secrets);
  if ("reason" in out) return { _tag: "held", reason: out.reason };
  if ("reason" in err) return { _tag: "held", reason: err.reason };
  return { _tag: "text", out: out.text, err: err.text };
};

const say = (line: string) => process.stderr.write(`probe: ${line}\n`);
/** Ends the command with `code`, after every `finally` on the way out has run. */
class Stop extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
function fail(code: number, line: string): never {
  throw new Stop(code, line);
}

const sbx = (args: ReadonlyArray<string>, input?: string) => {
  const r = spawnSync("sbx", args, {
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (r.error !== undefined) fail(64, `can't run sbx (${r.error.message}): is it installed?`);
  return { ok: r.status === 0, out: r.stdout, err: r.stderr };
};
const must = (args: ReadonlyArray<string>, what: string, input?: string) => {
  const r = sbx(args, input);
  if (!r.ok) fail(1, `${what} failed: ${(r.err || r.out).trim()}`);
  return r.out;
};
const exists = () => sbx(["exec", NAME, "true"]).ok;

/**
 * This side's record of the probe sandbox: whether its `up` finished, the
 * sites whose cookies have been in it and the exit addresses it was seen
 * with.  Only one probe command runs at a time (`locked`), so no run starts
 * while another's cookie is in the sandbox, unchecked by it.
 */
type ProbeRecord = {
  readonly created: string;
  readonly ready: boolean;
  readonly sites: ReadonlyArray<string>;
  readonly exits: ReadonlyArray<string>;
};
const LOCK = `${RECORD}.lock`;
/**
 * Runs `f` holding the probe's lock.  The lock appears whole, its pid in it
 * (a link to a written file), and a lock whose process has ended is left
 * for a person to remove: two commands taking it over at once could both
 * win.
 */
const locked = async (f: () => Promise<void>) => {
  const mine = `${LOCK}.${process.pid}`;
  fs.writeFileSync(mine, `${process.pid}\n`, { mode: 0o600 });
  try {
    fs.linkSync(mine, LOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const pid = Number(fs.readFileSync(LOCK, "utf8"));
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    fail(
      64,
      alive
        ? `another probe command (pid ${pid}) is running: wait for it`
        : `a probe command (pid ${pid}) ended without freeing its lock: make sure none runs, then remove ${LOCK}`,
    );
  } finally {
    fs.rmSync(mine, { force: true });
  }
  try {
    await f();
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
};
const readRecord = (): ProbeRecord | undefined => {
  try {
    return JSON.parse(fs.readFileSync(RECORD, "utf8")) as ProbeRecord;
  } catch {
    return undefined;
  }
};
const writeRecord = (r: ProbeRecord) => {
  const next = `${RECORD}.${process.pid}`;
  fs.writeFileSync(next, `${JSON.stringify(r)}\n`, { mode: 0o600 });
  fs.renameSync(next, RECORD);
};
const addToRecord = (add: { sites?: ReadonlyArray<string>; exits?: ReadonlyArray<string> }) => {
  const r = readRecord() ?? fail(64, `the record of ${NAME} is gone: \`pnpm probe down\``);
  writeRecord({
    ...r,
    sites: [...new Set([...r.sites, ...(add.sites ?? [])])],
    exits: [...new Set([...r.exits, ...(add.exits ?? [])])],
  });
};

/**
 * Refuses while sbx would weaken the sandbox: a global secret its proxy
 * would add to the sandbox's requests, or an upstream proxy, under which it
 * checks names only.
 */
const preflight = () => {
  const secrets = JSON.parse(must(["secret", "ls", "--json"], "listing sbx's secrets")) as {
    secrets: ReadonlyArray<{ scope: string; name: string }>;
    custom_secrets: ReadonlyArray<unknown>;
  };
  const extra = secrets.secrets.filter((s) => s.scope === "global" && s.name !== "anthropic");
  if (extra.length > 0 || secrets.custom_secrets.length > 0)
    fail(
      64,
      `sbx holds a global secret its proxy would add to the probe's requests (${
        extra.map((s) => s.name).join(", ") || "a custom one"
      }): remove it first`,
    );
  for (const key of ["proxy", "proxy.sandbox"])
    if (must(["settings", "get", key], `reading sbx's ${key}`).trim() !== "")
      fail(64, `sbx has an upstream proxy (${key}), under which its address denies don't hold`);
};

// sbx's own authorizer, asked about one target in this sandbox's policy.
// It exits non-zero on a deny, so its JSON decides.
const allowed = (target: string): boolean => {
  const r = sbx(["policy", "check", "network", "--sandbox", NAME, "--json", target]);
  try {
    return (JSON.parse(r.out) as { allowed: boolean }).allowed === true;
  } catch {
    return fail(1, `checking ${target} failed: ${(r.err || r.out).trim()}`);
  }
};

// A server on the Mac's loopback whose page is a fresh secret, so a reply
// that reaches the sandbox shows in its output; it counts every request.
const canary = async () => {
  const secret = crypto.randomBytes(16).toString("hex");
  let requests = 0;
  const server = http.createServer((_req, res) => {
    requests += 1;
    res.end(secret);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    secret,
    port,
    requests: () => requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

/**
 * Proves the probe's denies before first use: sbx's authorizer refuses each
 * rule's witness, the Mac's own addresses, an IPv4-mapped address and an
 * odd port, and allows a public host on 80 and 443; then, with a canary's
 * port opened for the test, nothing in the sandbox reaches the Mac's
 * loopback through a name that resolves to it, `host.docker.internal`, its
 * gateway, `localhost` or an IPv4-mapped address, through sbx's proxy or
 * around it, while a public host answers.  sbx checks a name's address
 * after it dials, so a host on the LAN may see a connection open and close,
 * and no request.
 */
const prove = async (denies: ReadonlyArray<readonly [rule: string, witness: string]>) => {
  const wrong = [
    ...[...denies.map(([, w]) => w), ...ALSO_DENIED]
      .filter((t) => allowed(t))
      .map((t) => `${t} allowed`),
    ...ALLOWED.filter((t) => !allowed(t)).map((t) => `${t} denied`),
  ];
  if (wrong.length > 0) fail(1, `the policy is wrong: ${wrong.join(", ")}`);
  await proveReach();
};

// `prove`'s second half: what the sandbox reaches, with a canary on the Mac's loopback.
const proveReach = async () => {
  const c = await canary();
  const added = must(
    ["policy", "allow", "network", "--sandbox", NAME, `**:${c.port}`],
    "opening the canary's port",
  );
  const id = /Added rule (\S+)/.exec(added)?.[1];
  try {
    const names = ["127.0.0.1.nip.io", "localtest.me"];
    const resolved = sbx(["exec", NAME, "getent", "ahostsv4", ...names]).out;
    for (const n of names)
      if (
        !new RegExp(`^127\\.0\\.0\\.1\\s+\\S+\\s+${n.replace(/\./g, "\\.")}$`, "m").test(resolved)
      )
        fail(1, `can't prove the rebinding deny: ${n} doesn't resolve to 127.0.0.1 in the sandbox`);
    const targets = [
      ...names,
      "host.docker.internal",
      "gateway.docker.internal",
      "localhost",
      "[::ffff:127.0.0.1]",
    ].map((h) => `http://${h}:${c.port}/`);
    // Asynchronously, so this process's canary can answer meanwhile.
    const { stdout: tried } = await promisify(execFile)(
      "sbx",
      [
        "exec",
        NAME,
        "sh",
        "-c",
        `for u in "$@"; do curl -s -m 5 "$u"; curl -s -m 5 --noproxy '*' "$u"; done; echo
         curl -s -o /dev/null -m 15 -w 'public %{http_code}' https://example.com/`,
        "_",
        ...targets,
      ],
      { encoding: "utf8" },
    ).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? "" }));
    if (tried.includes(c.secret) || c.requests() > 0)
      fail(1, `the sandbox reached the Mac's loopback (${c.requests()} requests)`);
    if (!tried.trim().endsWith("public 200"))
      fail(1, `a public host didn't answer: ${tried.trim()}`);
  } finally {
    if (id !== undefined)
      sbx(["policy", "rm", "network", "--sandbox", NAME, "--id", id, "--force"]);
    await c.close();
  }
  if (allowed(`example.com:${c.port}`)) fail(1, `the canary's port ${c.port} stayed open`);
};

/** The addresses the sandbox's requests leave from, as public hosts see them now. */
const learnExits = (): ReadonlyArray<string> => {
  const r = sbx([
    "exec",
    NAME,
    "sh",
    "-c",
    'for u in "$@"; do curl -s -m 8 "$u"; echo; done',
    "_",
    ...EXIT_ECHOES,
  ]);
  return [...r.out.matchAll(/^ip=([0-9a-fA-F.:]+)$/gm)].map((m) => m[1] ?? "");
};

// The newest tools; FFmpeg the build pins.json ships (`$1` and `$2`: the URL
// and SHA-256 of the arm64 asset, `$3` and `$4` of the x64 one).
const INSTALL = `set -eu
mkdir -p ~/tools ~/.local/bin ~/work
cd ~/tools
python3 -m venv venv
venv/bin/pip install --quiet --disable-pip-version-check "yt-dlp[default]" gallery-dl
ln -sf ~/tools/venv/bin/yt-dlp ~/tools/venv/bin/gallery-dl ~/.local/bin/
case $(uname -m) in
  aarch64 | arm64) url=$1; sum=$2; dn=aarch64-unknown-linux-gnu ;;
  x86_64) url=$3; sum=$4; dn=x86_64-unknown-linux-gnu ;;
  *) echo "no tools for $(uname -m)" >&2; exit 1 ;;
esac
asset=\${url##*/}
curl -fsSL -o "$asset" "$url"
echo "$sum  $asset" | sha256sum -c --quiet -
python3 -I -c 'import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter="data")' "$asset" ffmpeg
ln -sf ~/tools/ffmpeg/*/bin/ffmpeg ~/tools/ffmpeg/*/bin/ffprobe ~/.local/bin/
deno=https://github.com/denoland/deno/releases/latest/download/deno-$dn.zip
curl -fsSL -o deno.zip "$deno"
curl -fsSL "$deno.sha256sum" | sed 's/ .*/  deno.zip/' | sha256sum -c --quiet -
unzip -oq deno.zip -d ~/.local/bin
rm -f "$asset" deno.zip
echo "yt-dlp $(yt-dlp --version), gallery-dl $(gallery-dl --version), $(ffmpeg -version | head -n 1 | cut -d' ' -f1-3), $(deno --version | head -n 1)"
`;

// The FFmpeg builds pins.json ships for Linux, a dated release that BtbN
// keeps: the URL and SHA-256 of the arm64 asset, then of the x64 one.
const ffmpegPins = (): ReadonlyArray<string> => {
  const pins = JSON.parse(
    fs.readFileSync(new URL("./tools/pins.json", import.meta.url), "utf8"),
  ) as {
    ffmpeg: {
      platforms: { [k: string]: { assets?: ReadonlyArray<{ url: string; sha256: string }> } };
    };
  };
  return ["linux-arm64", "linux-x64"].flatMap((p) => {
    const asset = pins.ffmpeg.platforms[p]?.assets?.[0];
    return asset === undefined
      ? fail(1, `pins.json has no FFmpeg build for ${p}`)
      : [asset.url, asset.sha256];
  });
};

const up = async () => {
  if (exists()) fail(64, `${NAME} is already up: finish its report, then \`pnpm probe down\``);
  preflight();
  must(["create", "--name", NAME, "--skills=off", "shell"], `creating ${NAME}`);
  writeRecord({ created: new Date().toISOString(), ready: false, sites: [], exits: [] });
  try {
    const denies = [...DENIES, ...macDenies()];
    must(["policy", "allow", "network", "--sandbox", NAME, OPEN.join(",")], "opening 80 and 443");
    must(
      ["policy", "deny", "network", "--sandbox", NAME, denies.map(([rule]) => rule).join(",")],
      "adding the denies",
    );
    await prove(denies);
    say("the denies hold");
    const exits = learnExits();
    if (!exits.some((a) => a.includes(".")))
      fail(1, "can't learn the sandbox's IPv4 exit address, so no output could be checked for it");
    process.stdout.write(
      must(["exec", NAME, "sh", "-c", INSTALL, "_", ...ffmpegPins()], "installing the tools"),
    );
    const r = readRecord() ?? fail(1, `the record of ${NAME} vanished during \`up\``);
    writeRecord({ ...r, ready: true, exits });
  } catch (e) {
    try {
      down();
    } catch (d) {
      say(`removing the half-made ${NAME} failed too: ${d instanceof Error ? d.message : d}`);
    }
    throw e;
  }
  say(
    `up; run commands with \`pnpm probe run -- <command>\`, and \`pnpm probe down\` after the report`,
  );
};

const run = async (args: ReadonlyArray<string>) => {
  const dash = args.indexOf("--");
  const own = dash < 0 ? args : args.slice(0, dash);
  const command = dash < 0 ? [] : args.slice(dash + 1);
  const site = own[0] === "--cookies" ? own[1] : undefined;
  if (command.length === 0 || own.length !== (site === undefined ? 0 : 2))
    fail(64, "usage: pnpm probe run [--cookies <site>] -- <command> ...");
  if (site !== undefined && !/^[a-z0-9-]+$/.test(site)) fail(64, `not a site key: ${site}`);
  if (!exists()) fail(69, `no probe sandbox: \`pnpm probe up\` first`);
  const record =
    readRecord() ??
    fail(64, `the record of which cookies ${NAME} held is gone: \`pnpm probe down\`, then up`);
  if (!record.ready)
    fail(64, `${NAME}'s \`up\` didn't finish, so its denies are unproven: \`pnpm probe down\``);
  preflight();
  const undenied = macDenies().filter(([, witness]) => allowed(witness));
  if (undenied.length > 0)
    fail(
      64,
      `the Mac has gained an address the sandbox may reach (${undenied.length}): \`pnpm probe down\`, then up again`,
    );

  // One read per site per run, so a run checks its output against the
  // cookies it sent even if the store's file changes meanwhile.
  const cache = new Map<string, DevCookies>();
  const read = (s: string) => {
    const found = cache.get(s) ?? readDevCookies(s);
    cache.set(s, found);
    return found;
  };
  const file = site === undefined ? undefined : `${COOKIES}/${site}.txt`;
  if (site !== undefined) {
    const found = read(site);
    if (found._tag === "none") fail(64, `${site}: ${found.reason}`);
    if (cookieSecret(site, found.text).values.length === 0)
      fail(64, `${site}: its cookies hold no value to check output against: is it a cookies.txt?`);
  }
  const checked = secretsFor(
    site === undefined ? record.sites : [...record.sites, site],
    record.exits,
    read,
  );
  if (checked._tag === "unchecked") fail(3, `nothing runs, since ${checked.reason}`);
  const secrets = [...checked.secrets];

  const chunks = { out: [] as Array<Buffer>, err: [] as Array<Buffer> };
  // The command runs in a process group of its own, which outlives the
  // `sbx exec` that started it: killing that client leaves the command
  // running, and yt-dlp writes its cookie jar back as it exits.
  const group = `${RUNS}/${crypto.randomBytes(8).toString("hex")}.pid`;
  let status = 1;
  let stopped = false;
  let child: ReturnType<typeof spawn> | undefined;
  // Ctrl-C stops the command, and the cookie still comes out.
  const stop = () => {
    stopped = true;
    child?.kill();
  };
  process.on("SIGINT", stop).on("SIGTERM", stop).on("SIGHUP", stop);
  let removed = true;
  try {
    if (site !== undefined && file !== undefined) {
      addToRecord({ sites: [site] });
      const found = read(site);
      must(
        ["exec", "-i", NAME, "sh", "-c", 'umask 077; mkdir -p "${1%/*}"; cat >"$1"', "_", file],
        `copying ${site}'s cookies in`,
        found._tag === "cookies" ? found.text : "",
      );
    }
    if (!stopped) {
      const argv = command.map((a) => (file === undefined ? a : a.replaceAll("{cookies}", file)));
      const c = spawn(
        "sbx",
        [
          "exec",
          NAME,
          "setsid",
          "-w",
          "sh",
          "-c",
          'mkdir -p "${1%/*}"; echo $$ >"$1"; shift; cd ~/work && exec "$@"',
          "_",
          group,
          ...argv,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      child = c;
      c.stdout.on("data", (b: Buffer) => chunks.out.push(b));
      c.stderr.on("data", (b: Buffer) => chunks.err.push(b));
      status = await new Promise<number>((resolve) => {
        c.on("error", () => resolve(1));
        c.on("close", (code) => resolve(code ?? 1));
      });
    }
  } finally {
    // Ends what is left of the command's group, then prints the jar as the
    // run left it and removes it, so values the site rotated in are
    // checked too.  It says so itself when that fails, since an error may
    // already be on its way out.
    let gone = { ok: false, out: "" };
    try {
      gone = sbx([
        "exec",
        NAME,
        "sh",
        "-c",
        `if [ -s "$1" ]; then
         g=$(cat "$1")
         if kill -TERM "-$g" 2>/dev/null; then
           i=0
           while kill -0 "-$g" 2>/dev/null && [ "$i" -lt 30 ]; do sleep 0.1; i=$((i + 1)); done
           kill -KILL "-$g" 2>/dev/null
         fi
       fi
       rm -f -- "$1"
       [ -z "$2" ] || { cat -- "$2" 2>/dev/null; rm -f -- "$2"; }`,
        "_",
        group,
        file ?? "",
      ]);
    } catch {}
    if (site !== undefined) {
      removed = gone.ok;
      if (!removed)
        say(
          `removing ${site}'s cookies failed, so they may still be in the sandbox: \`pnpm probe down\``,
        );
      const rotated = cookieSecret(site, gone.out, `${site}'s cookies as the run left them`);
      const before = new Set(
        secrets.flatMap((s) => (s.of === `${site}'s cookies` ? s.values : [])),
      );
      if (rotated.values.length > 0) {
        secrets.push(rotated);
        if (rotated.values.some((v) => !before.has(v)))
          say(
            `${site} rotated cookie values during this run: files it wrote in ~/work may hold them, which later runs can't check`,
          );
      }
    }
    process.off("SIGINT", stop).off("SIGTERM", stop).off("SIGHUP", stop);
  }
  if (!removed) fail(1, "the output isn't printed");

  const exits = learnExits();
  if (exits.length > 0) {
    addToRecord({ exits });
    secrets.push(exitSecret(exits));
  }
  const got = release({ out: Buffer.concat(chunks.out), err: Buffer.concat(chunks.err) }, secrets);
  if (got._tag === "held") fail(3, `the output isn't printed: ${got.reason}`);
  process.stdout.write(got.out);
  process.stderr.write(got.err);
  process.exitCode = stopped ? 130 : status;
};

const down = () => {
  fs.rmSync(RECORD, { force: true });
  if (exists()) must(["rm", "--force", NAME], `removing ${NAME}`);
  say(`${NAME} is gone`);
};

if (import.meta.main) {
  const [verb, ...rest] = process.argv.slice(2);
  try {
    if (verb === "up") await locked(up);
    else if (verb === "run") await locked(() => run(rest));
    else if (verb === "down") await locked(async () => down());
    else fail(64, "usage: pnpm probe up | run [--cookies <site>] -- <command> ... | down");
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    say(e.message);
    process.exitCode = e.code;
  }
}
