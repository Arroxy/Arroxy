// A window's catalogs as the network serves them, for a test in Node, whose
// `fetch` reads no files: the file each URL names, the window's own by its
// path from Vite's root (the repo's, in a test) and the client's by its
// file URL.
import { readFile } from "node:fs/promises";

const root = new URL("../../../", import.meta.url);

/** The catalog file `url` names, as a fetch's answer. */
export const catalogFile = async (url: string | URL): Promise<Response> =>
  new Response(await readFile(new URL(String(url).replace(/^\//, ""), root)));
