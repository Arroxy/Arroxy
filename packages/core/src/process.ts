// Where the daemon listens and its discovery file (ARCHITECTURE.md, Daemon,
// "The discovery file").  Its lock and the checks on a PID are in
// `@arroxy/os`, which clients share.

import * as os from "node:os";
import * as path from "node:path";
import { type Discovery, discoveryPath, readDiscovery } from "@arroxy/os/discovery";
import { Effect } from "effect";
import { dataFolderFiles as files } from "./files.ts";

// **Local transports:** a Unix socket in a folder only this user can open,
// with a short path, since macOS caps socket paths at 104 bytes and deep
// per-checkout paths hit it; on Windows a named pipe named with the
// per-start ID, since a fixed name can be squatted and Node can't restrict
// a pipe to its user.
export const endpointFor = (startId: string): Effect.Effect<string, unknown> =>
  Effect.gen(function* () {
    if (process.platform === "win32") return `\\\\.\\pipe\\arroxy-${startId}`;
    // Linux's per-user runtime folder when there is one, which no other user
    // can pre-create; the temp folder otherwise.
    const runtime = process.platform === "linux" ? process.env["XDG_RUNTIME_DIR"] : undefined;
    const dir =
      runtime !== undefined && runtime !== ""
        ? path.join(runtime, "arroxy")
        : path.join(os.tmpdir(), `arroxy-${os.userInfo().uid}`);
    yield* files.mkdir(dir, 0o700);
    const st = yield* files.lstat(dir);
    if (st === undefined || !st.dir || st.uid !== os.userInfo().uid || (st.mode & 0o077) !== 0)
      return yield* Effect.fail(new Error(`${dir} is not a private folder of this user`));
    return path.join(dir, `${startId.slice(0, 16)}.sock`);
  });

// Lets go of what a socket left on disk.  A named pipe leaves nothing and
// goes with its server; asking the OS about one still open fails with EBUSY.
export const removeEndpoint = (endpoint: string): Effect.Effect<void, unknown> =>
  process.platform === "win32" ? Effect.void : files.remove(endpoint);

// Readable only by the user, replaced whole.
export const writeDiscovery = (dataFolder: string, d: Discovery): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const file = discoveryPath(dataFolder);
    const tmp = `${file}.${process.pid}`;
    yield* files.write(tmp, JSON.stringify(d), 0o600);
    // On failure it goes: it holds this start's token.
    yield* files.rename(tmp, file).pipe(Effect.tapError(() => Effect.ignore(files.remove(tmp))));
  });

// Only while it still names this start, so a newer daemon's file is kept.
export const removeDiscovery = (
  dataFolder: string,
  startId: string,
): Effect.Effect<void, unknown> =>
  Effect.suspend(() =>
    readDiscovery(dataFolder)?.startId === startId
      ? files.remove(discoveryPath(dataFolder))
      : Effect.void,
  );
