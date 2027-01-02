// The browser host (packages/browser-host) where a test's own browser looks
// for it: run from its source over the core of the test's data folder.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_NAME } from "@arroxy/contract/browserHost";
import { TEST_ID } from "../build.ts";
import { FIREFOX_ID, hostsIn } from "./firefox.ts";

const main = fileURLToPath(new URL("../../browser-host/src/main.ts", import.meta.url));
const sh = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * Tells the test's browser where the host is: Chrome's family looks in its
 * `profile`, Firefox in its `home`.  `folder` is the test's own.
 */
export const installHost = (
  where: { readonly profile: string } | { readonly home: string },
  folder: string,
  data: string,
): void => {
  const launcher = path.join(folder, "host.sh");
  fs.writeFileSync(
    launcher,
    `#!/bin/sh\nARROXY_DATA=${sh(data)} exec ${sh(process.execPath)} ${sh(main)}\n`,
    { mode: 0o700 },
  );
  const name = `${HOST_NAME}.test`;
  const hosts =
    "home" in where ? hostsIn(where.home) : path.join(where.profile, "NativeMessagingHosts");
  fs.mkdirSync(hosts, { recursive: true });
  fs.writeFileSync(
    path.join(hosts, `${name}.json`),
    JSON.stringify({
      name,
      description: "Arroxy",
      path: launcher,
      type: "stdio",
      ...("home" in where
        ? { allowed_extensions: [FIREFOX_ID] }
        : { allowed_origins: [`chrome-extension://${TEST_ID}/`] }),
    }),
  );
};
