// A core whose tools list the build ships is out of date and names yt-dlp
// and BgUtils with no build for this computer: the core record's notices
// then say all three, the tools' needing the user.  BgUtils has no own
// file, so no setting, and the list's tools have no row: its notice alone
// shows it.  The list is signed with a key made for
// the scenario, which the daemon trusts as its build's own.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect } from "effect";
import { encodeList, type Manifest } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import type { Scenario } from "../build.ts";

/**
 * Writes into `folder` a tools list out of date since 2020 that names
 * `tools`, signed with a key made for it, and answers the daemon's flags
 * that make it the build's own.
 */
export const staleList = (folder: string, tools: Manifest["tools"]) => {
  const at = path.join(folder, "tools-source");
  fs.mkdirSync(at, { recursive: true });
  const keys = generateKeys();
  const list = encodeList({
    format: 1,
    sequence: 1,
    expires: "2020-01-01T00:00:00Z",
    hosts: [],
    consentRegions: [],
    extensionStores: [],
    tools,
    refused: [],
    orders: {},
  });
  fs.writeFileSync(path.join(at, "manifest.json"), list);
  fs.writeFileSync(path.join(at, "manifest.json.sig"), sign(list, keys.privateKey));
  fs.writeFileSync(path.join(at, "manifest.pub"), keys.publicKey);
  return ["--tools", at];
};

export const toolNotices: Scenario = {
  about:
    "a core with nothing added whose tools list is out of date and has no yt-dlp or BgUtils for this computer",
  daemon: (folder) =>
    staleList(folder, {
      "yt-dlp": { versions: [{ version: "2026.01.01", platforms: {} }] },
      bgutils: { versions: [{ version: "1", platforms: {} }] },
    }),
  build: (ctx) =>
    Effect.gen(function* () {
      const queue = yield* ctx.call("get", { ref: { _tag: "queue" } });
      const codes = (queue["notices"] as ReadonlyArray<{ code: string; tool?: string }>).map((n) =>
        n.tool === undefined ? n.code : `${n.code}:${n.tool}`,
      );
      for (const code of [
        "manifest_stale",
        "no_tool_for_platform:yt-dlp",
        "no_tool_for_platform:bgutils",
      ])
        if (!codes.includes(code))
          return yield* Effect.fail(
            new Error(`expected a ${code} notice, got ${codes.join(", ")}`),
          );
      return { refs: [] };
    }),
};
