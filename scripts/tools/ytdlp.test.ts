// What of an upstream release goes into a build with no one looking: only files
// its signed checksums name, and only packages its own tag pins.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { checkSignature } from "./upstream.ts";
import { newestStable, releaseOf, type Upstream } from "./ytdlp.ts";

const VERSION = "2026.12.12";
// captured 2026-12-22 from yt-dlp 2026.12.12's release:
//   curl -L https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/SHA2-256SUMS{,.sig}
const SUMS = Buffer.from(`64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf  yt-dlp
4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6  yt-dlp.exe
8376e3b29d340851a8e17fe1d061dc78c9e9ff137f0e3bc21581105039acec25  yt-dlp.tar.gz
3d672ebda85418e572033f6239c9f93f1c93b0db4f85460a84e62333e3e2a229  yt-dlp_arm64.exe
57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a  yt-dlp_linux
37490532c844b62736f0625b355ef7af7f9006ffc7a7fcb51a4a0edd07294367  yt-dlp_linux.zip
13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a  yt-dlp_linux_aarch64
e8d0d7891d24b558aa8d99bcd159b0bc9673c07c85c3fb3ba492df8ebae08d16  yt-dlp_linux_aarch64.zip
ae920825cc2b69037fc362721f50d004a197aafd9a6ed06fe2ef6e7dc0920c72  yt-dlp_linux_armv7l.zip
1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619  yt-dlp_macos
29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991  yt-dlp_macos.zip
ef3fa2279d4376927febe79aecae088d51b5ee45497c026f7cde650d3f0afbdc  yt-dlp_musllinux
89b0837c112fc0edce8a4974a908b962215f3e5b4af0a168429203e4a26435e1  yt-dlp_musllinux.zip
d9378bb91b2c318c166a5779cddc18a2e388652d8153d651726153e2635cbc7e  yt-dlp_musllinux_aarch64
b440102989ccded30b1bcad18d29f5cec521c1f03af9abeb5480090e254f2d31  yt-dlp_musllinux_aarch64.zip
838224680e56894d2873fad6441c29a6f52641d96f7ecfd03dd3c799be53a9d7  yt-dlp_win.zip
90c1380673d50cf1e5d864328e04036c2199d08ea4205a165ddb386fa9364e1f  yt-dlp_win_arm64.zip
20159f662f2f3b7a3d5571df665a67bb3364aef3a356874d83cb218e93671c2d  yt-dlp_win_x86.zip
297e4b4e86a1b7fe35c154b1391e99bca7e3025b7dd96afa9fca794389acc863  yt-dlp_x86.exe
`);
const SIG = Buffer.from(
  `
iQIzBAABCgAdFiEErAy75oSNaoc0ZK9OV89lkztadYEFAmsd47oACgkQV89lkztadYFNrBAAmqy5zo+oXzIkxxFNiABQ80HR
JLh9IgrVGuwjBKNH9Tkyd7eqPxJMAx8Y+Y708T/j4CeNB+M3R8YAOOVzUj1MN6BAQY4OrcwprX2dzxTL7zWqMHY2M6Zz5A+s
f27bc3EMDLrI7Kc1yACFHr1j1dWXGl/yxhMlvncwHRhpOd7jAVP2Lz0HUxwLsW6i12dV1vg+Ep7bfSD0XR6IEMocMFchIaEv
aih9G9L3DnWonQU88Yhq73q5/WACao7jsfvoGjrJ0usAvAWNq8ph7L4s40RjZtdVzpo8q3AKxbktEMvJiusahaEtGFU9/EQc
KUv13YzFiQRYNgiywQx0iufdvIy5k5fOYL+TXiyMuc3lIVZ60uU9yVgLxc83dU3rZG0KWLl2WqZn9VJNK5FW26dYtJh4QohF
i+1qtQbmSVnUXvHoB296dPUaialRRL5duIju2qfizJV9PvXdlCKCidbrkByRD4wUC9mcwBVRrXdy6kSNj5xiQd5tSkF7SqMM
75hu6csjaQaBW2OK9ut5q0SrPluD2lQ+cTjfXlQlTRheUSDWr/ILsOg4rAqmw/lkrJJpBpTjCmWyH7g1iA55sVRCfnXzaC1Y
9vld9/1nFY1Cf4BJ3U+fnrdBCYe77HDjJcfHjH/FIuUsKeCe3pCwuKFvoObDc++aEhq3fDUNDTUGV5Lxrfk=
`,
  "base64",
);
// Hand-made with `gpg --quick-gen-key`, its private half thrown away.
const ANOTHER_KEY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

mDMEayq39xYJKwYBBAHaRw8BAQdAq02a1Am+kFmLGEss2BT/2c/uuKepFppc6PUC
E37vKbS0DVNvbWVib2R5IGVsc2WIrwQTFgoAVxYhBDmJJdd+cGdD2th3Kg/iV/1P
4fe9BQJrKrf3GxSAAAAAAAQADm1hbnUyLDIuNSsxLjEyLDAsMwIbAwULCQgHAgIi
AgYVCgkICwIEFgIDAQIeBwIXgAAKCRAP4lf9T+H3vT2YAP9LOqHdfSZ+KvRwYKSD
cMx/vq8SJcx+OiYBfwEO4UWU2wD/SnA32DsI4Af2USAa/jNNk9/Q+/KqhrpClqxy
STW5tAU=
=ZRIU
-----END PGP PUBLIC KEY BLOCK-----
`;

const COMMIT = "c".repeat(40);
const [SDIST, WHEEL] = ["1".repeat(64), "2".repeat(64)];
// Upstream as `releaseOf` reads it: the real checksums; its requirements lists
// and PyPI's answer hand-written, in the form of both, with one package.
const upstream = (o: { sums?: Buffer; sdist?: string } = {}): Upstream => ({
  commitOf: async () => COMMIT,
  get: async (url) => {
    if (url.endsWith("/SHA2-256SUMS")) return o.sums ?? SUMS;
    if (url.endsWith("/SHA2-256SUMS.sig")) return SIG;
    if (url.includes(`/${COMMIT}/bundle/requirements/`))
      return Buffer.from(
        `mutagen==1.47.0 \\\n    --hash=sha256:${SDIST} \\\n    --hash=sha256:${WHEEL}\n`,
      );
    if (url === "https://pypi.org/pypi/mutagen/1.47.0/json")
      return Buffer.from(
        JSON.stringify({
          urls: [
            ["bdist_wheel", "mutagen-1.47.0-py3-none-any.whl", WHEEL],
            ["sdist", "mutagen-1.47.0.tar.gz", o.sdist ?? SDIST],
          ].map(([packagetype, name, sha256]) => ({
            packagetype,
            url: `https://files.pythonhosted.org/packages/${name}`,
            digests: { sha256 },
          })),
        }),
      );
    throw new Error(`nothing at ${url}`);
  },
});
const pin = (file: string) => ({
  version: "2026.11.23",
  platforms: {
    "linux-x64": {
      assets: [
        {
          url: `https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/${file}`,
          sha256: "0".repeat(64),
        },
      ],
      keep: ["."],
      files: { "yt-dlp": "yt-dlp_linux" },
    },
  },
});
const source = { version: "2026.11.23", note: "", items: [] };
const release = (from: Upstream, file = "yt-dlp_linux.zip", version = VERSION) =>
  releaseOf(version, pin(file), source, from);

it("pins a release's files at the hashes its signed checksums give, and the source of each package it bundles", async () => {
  const { pin: made, source: sources } = await release(upstream());
  expect(made).toMatchObject({
    version: VERSION,
    platforms: {
      "linux-x64": {
        assets: [
          {
            url: `https://github.com/yt-dlp/yt-dlp/releases/download/${VERSION}/yt-dlp_linux.zip`,
            sha256: "37490532c844b62736f0625b355ef7af7f9006ffc7a7fcb51a4a0edd07294367",
          },
        ],
      },
    },
  });
  expect(sources.items).toEqual([
    { git: "https://github.com/yt-dlp/yt-dlp.git", commit: COMMIT, path: "yt-dlp" },
    {
      url: "https://files.pythonhosted.org/packages/mutagen-1.47.0.tar.gz",
      sha256: SDIST,
      path: "mutagen-1.47.0.tar.gz",
    },
  ]);
});

it.each([
  {
    case: "whose checksums were changed after they were signed",
    from: upstream({ sums: Buffer.from(SUMS.toString().replace("37490532", "00000000")) }),
    error: /aren't signed by the key/,
  },
  {
    case: "whose checksums name no file a platform takes",
    file: "yt-dlp_linux_riscv64.zip",
    error: /no signed checksum for linux-x64's yt-dlp_linux_riscv64\.zip/,
  },
  {
    case: "with a package whose source on PyPI isn't the one it pins",
    from: upstream({ sdist: "3".repeat(64) }),
    error: /no source of mutagen==1\.47\.0/,
  },
  { case: "that isn't a stable one", version: "2026.12.12.dev0", error: /isn't a stable/ },
])("refuses a release $case", async ({ from = upstream(), file, version, error }) => {
  await expect(release(from, file, version)).rejects.toThrow(error);
});

it("takes only yt-dlp's own key's signature", async () => {
  await checkSignature(SUMS, SIG, path.join(import.meta.dirname, "yt-dlp-signing-key.asc"));
  const key = path.join(tempFolder("key"), "another.asc");
  fs.writeFileSync(key, ANOTHER_KEY);
  await expect(checkSignature(SUMS, SIG, key)).rejects.toThrow("aren't signed by the key");
});

it("reads the newest stable from where the latest release's page leads, and takes nothing else for one", async () => {
  let to = `/yt-dlp/yt-dlp/releases/tag/${VERSION}`;
  const server = http.createServer((_, res) => res.writeHead(302, { location: to }).end());
  onTestFinished(() => void server.close());
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const latest = `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest`;
  expect(await newestStable(latest)).toBe(VERSION);
  for (to of ["/yt-dlp/yt-dlp/releases", "/yt-dlp/yt-dlp/releases/tag/nightly"])
    await expect(newestStable(latest)).rejects.toThrow("leads to no stable release");
});
