// Ed25519 signatures over a manifest's exact bytes, kept in a detached
// file beside it (`manifest.json.sig`, base64).  The core checks with a public
// key built into the build; the publish script signs with the private key,
// which never enters the repo.  Keys are PEM: SPKI public, PKCS#8 private.

import * as crypto from "node:crypto";

export const sign = (bytes: Uint8Array, privateKeyPem: string): Uint8Array =>
  new TextEncoder().encode(
    `${crypto.sign(null, bytes, crypto.createPrivateKey(privateKeyPem)).toString("base64")}\n`,
  );

// False for any signature that doesn't check, a malformed one included.
export const verify = (bytes: Uint8Array, signature: Uint8Array, publicKeyPem: string): boolean => {
  try {
    const raw = Buffer.from(new TextDecoder().decode(signature).trim(), "base64");
    return (
      raw.length === 64 && crypto.verify(null, bytes, crypto.createPublicKey(publicKeyPem), raw)
    );
  } catch {
    return false;
  }
};

export const generateKeys = (): { readonly publicKey: string; readonly privateKey: string } => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
};
