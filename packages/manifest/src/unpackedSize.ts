// Apart from `tar.ts`, whose every line is hashed into the names of the
// tools' builds (`RECIPE_CODE` in `scripts/tools/inputs.ts`): a change there
// has the next publish build every tool again.

import * as fs from "node:fs";
import { pipeline } from "node:stream/promises";
import * as zlib from "node:zlib";

/** The room what a `.tar.br` holds takes: its tar's size, a little over its files'. */
export const unpackedSize = async (archive: string, signal?: AbortSignal): Promise<number> => {
  let size = 0;
  await pipeline(
    fs.createReadStream(archive),
    zlib.createBrotliDecompress(),
    async (source: AsyncIterable<Buffer>) => {
      for await (const chunk of source) size += chunk.length;
    },
    signal === undefined ? {} : { signal },
  );
  return size;
};
