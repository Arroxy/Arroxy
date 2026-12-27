// Captured from the tag v1.0.0, `packages/core/src/update.ts` (`releaseFiles`
// and `releaseFile`, less its other platforms), the same in v1.0.1, v1.1.0 and
// v1.2.0: how those installs read a release's feed on Windows, which no later
// release can change.
export const releasedInstaller = (text: string): string | undefined => {
  const out: Array<{ name: string; size?: number; sha512?: string }> = [];
  let entry: { name: string; size?: number; sha512?: string } | undefined;
  let inFiles = false;
  for (const line of text.split(/\r?\n/)) {
    const value = (v: string) => v.trim().replace(/^(['"])(.*)\1$/, "$2");
    if (/^\S/.test(line)) {
      inFiles = /^files:\s*$/.test(line);
      entry = undefined;
      continue;
    }
    if (!inFiles) continue;
    const url = /^\s*-\s+url:(.*)$/.exec(line);
    if (url !== null) out.push((entry = { name: value(url[1]!) }));
    const field = /^\s+(sha512|size):(.*)$/.exec(line);
    if (field !== null && entry !== undefined)
      if (field[1] === "size") entry.size = Number(value(field[2]!));
      else entry.sha512 = value(field[2]!);
  }
  return out.find(
    (f) => f.size !== undefined && f.size > 0 && f.sha512 !== undefined && /\.exe$/i.test(f.name),
  )?.name;
};
