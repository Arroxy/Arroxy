// What Windows shows of a program under Properties, Details, for the two of
// Arroxy's own that the packager doesn't fill in: the `arroxy` command
// (launcher/build.ts) and the native module (native/build.ts).  A signing
// service takes a release only while each file it signs names the product and
// the version the release says it is.  Read by a build that runs without the
// packages' install, so it imports no package.

import { PRODUCT_NAME } from "../src/identity.ts";

/** One file's details. */
export interface FileDetails {
  readonly product: string;
  readonly company: string;
  // What Task Manager names a running program by.
  readonly description: string;
  // Four numbers, as the packager writes `Arroxy.exe`'s product version.
  readonly version: string;
}

/** The details of a file of Arroxy `version`, x.y.z, any prerelease part left out. */
export const fileDetails = (version: string, description: string): FileDetails => {
  const numbers = /^(\d+)\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version)?.slice(1);
  if (numbers === undefined) throw new Error(`Not a version of the form x.y.z: ${version}`);
  return {
    product: PRODUCT_NAME,
    company: PRODUCT_NAME,
    description,
    version: [...numbers, "0"].join("."),
  };
};
