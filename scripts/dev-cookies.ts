// Prints the dev cookie store's file for each site named, one line each as
// `<site> <path>`, for scripts/real-site.sh to copy into its sandbox, and on
// stderr whether each site is signed in or why not.  Exit 64: the store is
// misplaced (@arroxy/dev/cookies).
//
//   node scripts/dev-cookies.ts <site> ...

import { devSignIn, STORE_VARIABLE, storeMisplaced } from "../packages/dev/src/cookies.ts";

const say = (line: string) => process.stderr.write(`real-site: ${line}\n`);

const misplaced = storeMisplaced();
if (misplaced !== undefined) {
  say(misplaced);
  process.exit(64);
}
if ((process.env[STORE_VARIABLE] ?? "") === "")
  say(`${STORE_VARIABLE} is unset: YouTube's signed-in cases fail and the other sites' skip`);
else
  for (const site of process.argv.slice(2)) {
    const found = devSignIn(site);
    if (found._tag === "none") say(`${site}: not signed in: ${found.reason}`);
    else {
      say(`${site}: signed in from ${found.path}`);
      process.stdout.write(`${site} ${found.path}\n`);
    }
  }
