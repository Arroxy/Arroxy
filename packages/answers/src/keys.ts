// The person's own keys for AI services: where they lie, and who reads them.
//
// Each lies in a file of its own in a folder of the data folder, which only
// its user may read (on Windows by the rights the user's profile gives it),
// never in the database, whose copies travel.  It is kept with the address it
// was given for and handed out for that address alone, so a changed address
// asks for the key again rather than send it somewhere new.
//
// In memory a key is a `Secret`, which prints as `<key>` however it is
// written out, so no log line, error or crash report can hold one by
// accident.  model.ts alone opens it, and takes it out of a service's errors
// and its list of models, where one may quote it.

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { inspect } from "node:util";

export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  /** The key itself, for the request that needs it; called here to keep it, and in model.ts. */
  open(): string {
    return this.#value;
  }
  toString(): string {
    return "<key>";
  }
  toJSON(): string {
    return "<key>";
  }
  [inspect.custom](): string {
    return "<key>";
  }
}

/** A typed or pasted key, or undefined where no service could have made it: empty, or with a blank, a quote, a backslash or a control character inside. */
export const secretOf = (typed: string): Secret | undefined => {
  const key = typed.trim();
  return /^[\x21\x23-\x5b\x5d-\x7e]{1,4096}$/.test(key) ? new Secret(key) : undefined;
};

/** Its calls take effect one after another, in the order they are made. */
export interface Keys {
  /** Keeps `key` as service `id`'s, for `address` alone, in place of the one before. */
  readonly put: (id: string, address: string, key: Secret) => Promise<void>;
  /** Service `id`'s key, or undefined when there is none for `address`. */
  readonly get: (id: string, address: string) => Promise<Secret | undefined>;
  /** Forgets service `id`'s key; one that isn't there is forgotten already. */
  readonly remove: (id: string) => Promise<void>;
  /** Forgets every key there is, but those of the services `but` names. */
  readonly removeAll: (but?: ReadonlyArray<string>) => Promise<void>;
}

// Zeros over a file before it goes, so that an undelete tool finds none of it.
// A disk that writes each change elsewhere, as APFS and btrfs do, keeps the old
// bytes until it needs their room.
const wipe = async (file: string): Promise<void> => {
  try {
    const handle = await fs.open(file, "r+");
    try {
      await handle.write(Buffer.alloc((await handle.stat()).size), 0, undefined, 0);
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Gone already, or not to be written: it is deleted all the same.
  }
  await fs.rm(file, { force: true });
};

/**
 * The keys in `folder`, a folder of their own, for its one user: a save cut
 * short leaves a part behind, which the next `makeKeys` clears.  An `id` is
 * Arroxy's, of letters, digits, `-` and `_`.  Each call rejects with the
 * system's error, which names the file and never the key.
 */
export const makeKeys = (folder: string): Keys => {
  const fileOf = (id: string) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error("not a service's id");
    return path.join(folder, `${id}.json`);
  };
  const wipeAll = async (which: (name: string) => boolean) => {
    const names = await fs.readdir(folder).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const name of names.filter(which)) await wipe(path.join(folder, name));
  };
  let last: Promise<unknown> = wipeAll((name) => name.endsWith(".tmp")).catch(() => {});
  const next = <A>(call: () => Promise<A>): Promise<A> => {
    const mine = last.then(call);
    last = mine.catch(() => {});
    return mine;
  };
  return {
    put: (id, address, key) =>
      next(async () => {
        const file = fileOf(id);
        const part = `${file}.${randomUUID()}.tmp`;
        await fs.mkdir(folder, { recursive: true, mode: 0o700 });
        await fs.chmod(folder, 0o700);
        try {
          const handle = await fs.open(part, "wx", 0o600);
          try {
            await handle.writeFile(JSON.stringify({ address, key: key.open() }));
            await handle.sync();
          } finally {
            await handle.close();
          }
          await wipe(file);
          await fs.rename(part, file);
        } finally {
          await wipe(part);
        }
      }),
    get: (id, address) =>
      next(async () => {
        let text: string;
        try {
          text = await fs.readFile(fileOf(id), "utf8");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
          throw e;
        }
        let kept: { readonly address?: unknown; readonly key?: unknown } | null;
        try {
          kept = JSON.parse(text) as typeof kept;
        } catch {
          return undefined; // JSON.parse's own error quotes the text, key and all
        }
        return kept?.address === address && typeof kept.key === "string"
          ? secretOf(kept.key)
          : undefined;
      }),
    remove: (id) =>
      next(async () => {
        const name = path.basename(fileOf(id));
        await wipeAll((n) => n === name || (n.startsWith(`${name}.`) && n.endsWith(".tmp")));
      }),
    removeAll: (but = []) =>
      next(async () => {
        const stay = new Set(but.map((id) => path.basename(fileOf(id))));
        await wipeAll((n) => !stay.has(n));
      }),
  };
};
