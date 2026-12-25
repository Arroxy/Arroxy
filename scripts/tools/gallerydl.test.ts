// What of a gallery-dl release goes into a build with no one looking: only the
// files its author signed.

import { expect, it } from "vitest";
import { releaseOf } from "./gallerydl.ts";

const VERSION = "1.32.23";
// captured 2026-12-25 from gallery-dl 1.32.23's release:
//   curl -L https://codeberg.org/mikf/gallery-dl/releases/download/v1.32.23/SHA256SUMS{,.sig}
const SUMS = `f21e8e5f821e631f5c0e4a38fb33603ce5c00a7cb7ff16866327296133eeac8c  gallery_dl-1.32.23-py3-none-any.whl
b965261f9f5680313683c6f50b8f55b4add428206f7a400ac6755eb02111f378  gallery_dl-1.32.23.tar.gz
17ce7be7a4a2d203cba100eb90bfae3b6f30d19fd6a69fee086554d7abdc21c0  gallery-dl.bin
558efa58ac58504c2a2612f91598f6d60cd55d7a07bf7b075007c89ad2c68397  gallery-dl.exe
9d6634c4750b16305346496858ac0bdbfad4db2ef01e44dbf746ece99243b38d  gallery-dl_x86.exe
`;
const SIG = Buffer.from(
  `
iQIzBAABCgAdFiEEPgn1kIMz3YPb3Oc3VoDKOJ02WogFAmsqThMACgkQVoDKOJ02WoijFQ//TTxkK/UN7Q+tGW+i344B3kj9syHm
aXbchhV63mZko7K/oImVgGoZ6LMc/cmN9iowqFwSo5piAMsA2CUI/ZqxhcBbYSausbz4IyBHKyEJj8QOcJwWLIiA17Gh0rOydRwz
d+yOef9+BE2VgRu0azQ4LjrUfH/w6U7Qmz10AWN66/zruoFkWOdcP2ZTCPlGJuW+Bp+pt/GM050t6pvGuKAI+sI6Zbv0vzOMxmHU
XnuIp7qkBm3rq9Hh91dUYMRDE4KjbvLAmnqT6tSlYSXwI/kWFDc2ln3cVPilFWv8JvNrRdi2TQB1NDHapZ1rvsRqiD9zwSB0/uHK
3vqru7jl9mbfCX587KPLEkc12EShdOl5UnXxXgbCHN83k1GoMvPCkM3laVd9j664YN42tJL944GT+H8zN7xvsH3hhfUMIsom2M1S
U4G/Jtbcj8VZZcE1hoybDTpUhNMwbm6wNJUHDNW5gDevUMRLoVje6s8wYonk9qyQ0FtqLLLjmzRbT8gYWRiCR2O1iDVeCkJMkzC5
2TiDi4S+AbmMSYbJSVTmTEtuGl9SkrU2dcdGi3IRTl3SO+NIogUS+1LBn1ZDdyMpdCMMp2zriNyu2q+ZOZ4ED8KvGSLO6ACXamki
np010XUTlMMl0fQxCAsIEDDbE9yojE+V0+e/1TRDYhgtQI4Uogy1JAc=
`,
  "base64",
);
const [WHEEL, ARCHIVE] = SUMS.split("\n").map((line) => line.slice(0, 64)) as [string, string];

// PyPI's answer is hand-written, modeled on its JSON of that version.
const from =
  ({ sums = SUMS, wheel = WHEEL } = {}) =>
  async (url: string) => {
    if (url.endsWith("/v1.32.23/SHA256SUMS")) return Buffer.from(sums);
    if (url.endsWith("/v1.32.23/SHA256SUMS.sig")) return SIG;
    if (url === "https://pypi.org/pypi/gallery-dl/1.32.23/json")
      return Buffer.from(
        JSON.stringify({
          urls: [
            { packagetype: "bdist_wheel", url: "https://f.test/w.whl", digests: { sha256: wheel } },
            { packagetype: "sdist", url: "https://f.test/s.gz", digests: { sha256: ARCHIVE } },
          ],
        }),
      );
    throw new Error(`asked for ${url}`);
  };
const python = { url: "https://f.test/python.tar.gz", sha256: "1".repeat(64) };
const certifi = {
  url: "https://f.test/certifi-1.tar.gz",
  sha256: "2".repeat(64),
  path: "certifi-1.tar.gz",
};
const wheelOf = (version: string) => ({
  url: `https://f.test/gallery_dl-${version}-py3-none-any.whl`,
  sha256: "3".repeat(64),
  into: "site-packages",
});
const platform = { assets: [python, wheelOf("1.32.22")], keep: ["."], files: { python: "python" } };
const pin = { version: "1.32.22", platforms: { "linux-x64": platform, "win32-x64": platform } };
const source = {
  version: "1.32.22",
  note: "",
  items: [
    {
      url: "https://f.test/gallery_dl-1.32.22.tar.gz",
      sha256: "4".repeat(64),
      path: "gallery_dl-1.32.22.tar.gz",
    },
    certifi,
  ],
};

it("takes a release's wheel for every platform and its source archive at the hashes its author signed, and leaves the rest of the pack as pinned", async () => {
  const made = await releaseOf(VERSION, pin, source, from());
  const wheel = { url: "https://f.test/w.whl", sha256: WHEEL, into: "site-packages" };
  for (const p of ["linux-x64", "win32-x64"] as const)
    expect(made.pin.platforms[p].assets).toEqual([python, wheel]);
  expect([made.pin.version, made.source.version]).toEqual([VERSION, VERSION]);
  expect(made.source.items).toEqual([
    { url: "https://f.test/s.gz", sha256: ARCHIVE, path: "gallery_dl-1.32.23.tar.gz" },
    certifi,
  ]);
});

it.each([
  {
    case: "whose checksums were changed after they were signed",
    from: from({ sums: SUMS.replace("f21e8e5f", "00000000") }),
    error: /aren't signed by the key/,
  },
  {
    case: "whose wheel on PyPI isn't the one its author signed",
    from: from({ wheel: "5".repeat(64) }),
    error: /PyPI doesn't have the gallery_dl-1\.32\.23-py3-none-any\.whl/,
  },
])("refuses a release $case", async (c) => {
  await expect(releaseOf(VERSION, pin, source, c.from)).rejects.toThrow(c.error);
});
