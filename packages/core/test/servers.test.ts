// Which server a path is on by the server's own address, as Windows reads it.

import { expect, test } from "vitest";
import { serversOf } from "../src/servers.ts";

const s = String.raw;
test.each([
  [s`\\NAS\Media\a`, "nas"],
  ["//nas/media", "nas"],
  [s`/\nas\media`, "nas"],
  [s`\\?\UNC\nas\media`, "nas"],
  ["//./unc/nas/media", "nas"],
  // Windows' other name for the same prefix, as written and as Node's clean-up
  // of a path leaves it.
  ["/??/UNC/nas/media", "nas"],
  [s`\\??\UNC\nas\media`, "nas"],
  ["/./??/UNC/nas/media", "nas"],
  [s`\Users\..\??\UNC\nas\media`, "nas"],
  [s`\\?\UNC\wsl$\..\nas\media`, "nas"],
  // Other names for what may be one computer are other servers.
  [s`\\nas.local\media`, "nas.local"],
  [s`\\nas@SSL@8443\DavWWWRoot\a`, "nas@ssl@8443"],
  // The system's own way to any server.
  [s`\\?\GLOBALROOT\Device\Mup\nas\media`, s`\\?\globalroot\device\mup\nas\media`],
  [s`\\?\C:\Users\ann`, undefined],
  [s`\??\C:\Users\ann`, undefined],
  // Folders of this computer's own drive, whatever their names.
  ["/./UNC/nas/media", undefined],
  [s`\\wsl.localhost\Ubuntu\home`, undefined],
  [s`Z:\media`, undefined],
  ["C:/Users/ann", undefined],
  ["~/Downloads", undefined],
  ["videos/Talks", undefined],
])("%s is on server %s", (path, server) => {
  expect([...serversOf([path])]).toEqual(server === undefined ? [] : [server]);
});

// What it says and where it leads, both asked about.
test.each([
  [s`\\?\UNC\used\..\nas\media`, ["used", "nas"]],
  [s`\\?\C:\..\UNC\nas\media`, [s`\\?\c:\..\unc\nas\media`, "nas"]],
])("%s is on both of %s", (path, servers) => {
  expect([...serversOf([path])]).toEqual(servers);
});
