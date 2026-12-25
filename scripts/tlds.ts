// Writes packages/contract/src/tlds.ts from IANA's list of top-level domains:
//   curl -fsS https://data.iana.org/TLD/tlds-alpha-by-domain.txt | node scripts/tlds.ts
// Run it by hand when a new domain is worth reading without its scheme.

import { writeFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { domainToUnicode } from "node:url";

const [version, ...names] = (await text(process.stdin)).trim().split("\n");
if (
  !version?.startsWith("# Version ") ||
  names.length < 1000 ||
  !names.every((n) => /^[A-Z0-9-]+$/.test(n))
)
  throw new Error("not IANA's list of top-level domains");
const words = names.map((n) => domainToUnicode(n.toLowerCase()));
if (words.includes("")) throw new Error("a name in the list doesn't decode");

const lines = [""];
for (const w of words) {
  const last = lines[lines.length - 1]!;
  if (last.length + w.length > 90) lines.push(w);
  else lines[lines.length - 1] = last === "" ? w : `${last} ${w}`;
}
writeFileSync(
  new URL("../packages/contract/src/tlds.ts", import.meta.url),
  `// The top-level domains there are, each in the script an address bar shows it
// in, so text can be told from a link typed without its scheme (address.ts).
// Written by scripts/tlds.ts from IANA's list; never edit it by hand.
// ${version.slice(2)}

// prettier-ignore
export const topLevelDomains: ReadonlySet<string> = new Set(
  \`
${lines.join("\n")}
\`
    .trim()
    .split(/\\s+/),
);
`,
);
