// Which web addresses lie beside the person: this computer's own, or one on
// their network, where servers seldom have a certificate and no proxy is asked.

const MAPPED = /^\[::ffff:([\da-f]{1,4}):([\da-f]{1,4})\]$/i;
/** Whether a host, as a `URL` writes it, is this computer or one beside it. */
export const nearby = (named: string): boolean => {
  // A name may end in the root's dot, and an IPv6 address may hold an IPv4 one.
  const host = named.replace(/\.$/, "").replace(MAPPED, (_, high: string, low: string) => {
    const [a, b] = [Number.parseInt(high, 16), Number.parseInt(low, 16)];
    return [a >> 8, a & 255, b >> 8, b & 255].join(".");
  });
  return (
    !/[.:]/.test(host) ||
    /\.(local|lan|home|internal|localhost|home\.arpa)$/i.test(host) ||
    (/^(0|127|10)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(
      host,
    ) &&
      /^[\d.]+$/.test(host)) ||
    /^\[(::1?\]|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i.test(host)
  );
};
