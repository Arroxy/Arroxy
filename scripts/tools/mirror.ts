// CI's read-through cache (build.ts `--mirror`): it serves
// https://<host>/<path> at <mirror>/<host>/<path>.

/** `url` as `mirror` serves it, or `url` itself when there is no mirror. */
export const mirrored = (mirror: string | undefined, url: string): string => {
  if (mirror === undefined) return url;
  const u = new URL(url);
  return `${mirror.replace(/\/$/, "")}/${u.host}${u.pathname}${u.search}`;
};
