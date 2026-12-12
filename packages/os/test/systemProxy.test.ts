// This computer's proxy as each OS names it (systemProxy.ts).  Windows'
// rows are the output of `reg query` captured on a test VM; macOS' `none`
// is `scutil --proxy` captured on a Mac, its other rows hand-written on
// that form (each file's `via` says how); Linux's are hand-written.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ask,
  bypasses,
  envProxy,
  macProxy,
  readSystemProxy,
  type SystemProxy,
  windowsProxy,
} from "../src/systemProxy.ts";

const captured = (file: string) =>
  JSON.parse(readFileSync(new URL(`./captured/${file}`, import.meta.url), "utf8")) as Record<
    string,
    string
  >;

describe("Windows' Internet Settings", () => {
  const reg = captured("windows-internet-settings.json");
  it.each<[string, SystemProxy]>([
    ["none", { _tag: "none" }],
    [
      "clash_like",
      {
        _tag: "proxy",
        url: "http://127.0.0.1:7890",
        bypass: ["localhost", "127.*", "10.*", "172.16.*", "192.168.*", "<local>"],
      },
    ],
    ["per_scheme", { _tag: "proxy", url: "http://10.0.0.2:8443", bypass: [] }],
    ["pac", { _tag: "script" }],
  ])("captured %s", (state, want) => {
    expect(windowsProxy(reg[state]!)).toEqual(want);
  });
  // Hand-written on the captured rows' form.
  const line = (name: string, type: string, value: string) =>
    `    ${name}    ${type}    ${value}\r\n`;
  it.each<[string, string, SystemProxy]>([
    [
      "a typed proxy enabled beside a script is taken, as old Arroxy's tools took it",
      line("ProxyEnable", "REG_DWORD", "0x1") +
        line("ProxyServer", "REG_SZ", "127.0.0.1:7890") +
        line("AutoConfigURL", "REG_SZ", "http://wpad.example/proxy.pac"),
      { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] },
    ],
    [
      "a SOCKS proxy alone is a SOCKS5 one",
      line("ProxyEnable", "REG_DWORD", "0x1") +
        line("ProxyServer", "REG_SZ", "socks=127.0.0.1:1080"),
      { _tag: "proxy", url: "socks5://127.0.0.1:1080", bypass: [] },
    ],
  ])("%s", (_, text, want) => {
    expect(windowsProxy(`\r\nHKEY_CURRENT_USER\\Software\r\n${text}\r\n`)).toEqual(want);
  });
});

describe("macOS' scutil --proxy", () => {
  const scutil = captured("macos-scutil-proxy.json");
  it.each<[string, SystemProxy]>([
    ["none", { _tag: "none" }],
    [
      "clash_like",
      {
        _tag: "proxy",
        url: "http://127.0.0.1:7890",
        bypass: ["localhost", "127.0.0.1", "*.local", "169.254/16", "10.*"],
      },
    ],
    [
      "socks_only",
      { _tag: "proxy", url: "socks5://127.0.0.1:1080", bypass: ["*.local", "169.254/16"] },
    ],
    ["pac", { _tag: "script" }],
    [
      "http_only_simple_hostnames",
      {
        _tag: "proxy",
        url: "http://192.168.1.5:3128",
        bypass: ["*.local", "169.254/16", "<local>"],
      },
    ],
  ])("%s (see the file's via: captured or hand-written)", (state, want) => {
    expect(macProxy(scutil[state]!)).toEqual(want);
  });
  it("takes a typed proxy enabled beside a script, as old Arroxy's tools took it", () => {
    // Hand-written on the `pac` row's form.
    const both = scutil["pac"]!.replace(
      "  ProxyAutoConfigEnable : 1\n",
      "  HTTPEnable : 1\n  HTTPPort : 3128\n  HTTPProxy : 10.0.0.2\n  ProxyAutoConfigEnable : 1\n",
    );
    expect(macProxy(both)).toMatchObject({ _tag: "proxy", url: "http://10.0.0.2:3128" });
  });
});

describe("Linux's environment", () => {
  // Hand-written, as curl documents its variables; where the reader parts
  // from curl, its comment says why.
  it.each<[string, Record<string, string>, SystemProxy]>([
    ["none set", {}, { _tag: "none" }],
    ["an empty one", { https_proxy: " " }, { _tag: "none" }],
    [
      "HTTPS's first, without a scheme",
      {
        HTTP_PROXY: "http://h:1",
        https_proxy: "127.0.0.1:7890",
        no_proxy: "localhost, .lan, example.com, 10.0.0.1",
      },
      {
        _tag: "proxy",
        url: "http://127.0.0.1:7890",
        bypass: ["localhost", ".lan", ".example.com", "10.0.0.1"],
      },
    ],
    [
      "HTTP's for HTTPS too when it is the only one",
      { http_proxy: "http://127.0.0.1:7890" },
      { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] },
    ],
    [
      "a socks:// one as SOCKS5, as GNOME and KDE export it",
      { ALL_PROXY: "socks://127.0.0.1:1080/" },
      { _tag: "proxy", url: "socks5://127.0.0.1:1080/", bypass: [] },
    ],
    [
      "ALL_PROXY's SOCKS one when no other is set",
      { ALL_PROXY: "socks5h://127.0.0.1:1080", NO_PROXY: "*" },
      { _tag: "proxy", url: "socks5h://127.0.0.1:1080", bypass: ["*"] },
    ],
  ])("%s", (_, env, want) => {
    expect(envProxy(env)).toEqual(want);
  });
});

it("reads each OS's own source, and fails where its command does", async () => {
  const asked: Array<string> = [];
  const ask = async (file: string, args: ReadonlyArray<string>) => {
    asked.push([file, ...args].join(" "));
    return "";
  };
  expect(await readSystemProxy({ platform: "darwin", env: {}, ask })).toEqual({ _tag: "none" });
  expect(await readSystemProxy({ platform: "win32", env: {}, ask })).toEqual({ _tag: "none" });
  expect(await readSystemProxy({ platform: "linux", env: { HTTP_PROXY: "h:3128" }, ask })).toEqual({
    _tag: "proxy",
    url: "http://h:3128",
    bypass: [],
  });
  await expect(
    readSystemProxy({
      platform: "darwin",
      env: {},
      ask: () => Promise.reject(new Error("timed out")),
    }),
  ).rejects.toThrow("timed out");
  expect(asked).toEqual([
    "/usr/sbin/scutil --proxy",
    expect.stringMatching(
      /\\System32\\reg\.exe query HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings$/,
    ),
  ]);
});

// The OS's own command, on a CI runner of that OS (never a person's
// computer, whose settings are theirs): it answers in the form the captured
// rows have, whatever proxy the runner has.
it.runIf(process.env["CI"] !== undefined && ["win32", "darwin"].includes(process.platform))(
  "this OS's own command answers in the form its reader reads",
  async () => {
    const out =
      process.platform === "win32"
        ? await ask(`${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\reg.exe`, [
            "query",
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
          ])
        : await ask("/usr/sbin/scutil", ["--proxy"]);
    expect(out).toMatch(
      process.platform === "win32"
        ? /^HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r?$/m
        : /^<dictionary> \{/,
    );
    expect((await readSystemProxy())._tag).toMatch(/^(none|proxy|script)$/);
  },
);

// Hand-written, modeled on the defaults Clash, macOS and Windows write and
// on curl's NO_PROXY.
it.each<[string, string, ReadonlyArray<string>, boolean]>([
  ["localhost, always", "localhost", [], true],
  ["a loopback address, always", "127.0.0.1", [], true],
  ["IPv6 loopback, always", "[::1]", [], true],
  ["a site, with nothing listed", "www.youtube.com", [], false],
  ["a name without a dot under <local>", "nas", ["<local>"], true],
  ["a name with one under <local>", "nas.lan", ["<local>"], false],
  ["a pattern", "printer.local", ["*.local"], true],
  ["a pattern that doesn't match", "example.com", ["*.local"], false],
  ["an address pattern", "10.1.2.3", ["10.*"], true],
  ["a short range", "169.254.10.1", ["169.254/16"], true],
  ["outside it", "169.253.10.1", ["169.254/16"], false],
  ["a full range", "192.168.7.9", ["192.168.0.0/16"], true],
  ["a name and its subdomains", "a.example.com", [".example.com"], true],
  ["the name itself", "example.com", ["example.com:443"], true],
  ["not a subdomain of a name listed without its dot", "a.example.com", ["example.com"], false],
  ["an IPv6 address", "[fe80::1]", ["fe80::1"], true],
  ["an IPv6 address with a port", "fe80::1", ["[fe80::1]:8080"], true],
  ["not a name that only ends alike", "notexample.com", ["example.com"], false],
  ["every host", "www.youtube.com", ["*"], true],
])("whether a host goes around the proxy: %s", (_, host, list, want) => {
  expect(bypasses(host, list)).toBe(want);
});
