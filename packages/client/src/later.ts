// What a person is told of before Arroxy has it: the areas a later release
// turns on (`comesLater`, @arroxy/contract/areas).

import { type Area, comesLater } from "@arroxy/contract/areas";
import { served } from "@arroxy/contract/served";
import { readSchema, type SchemaView } from "./schema.ts";

/**
 * The view of a core like the one whose `schema` record this is, with the areas
 * that come later on: what is in it and not in the core's own is what comes
 * later, so a client that meets a name it doesn't know looks here, and keeps no
 * list of its own.  None where the core turns none of them off.  It builds
 * the contract's schema again (a fifth of a second), so ask only for such a
 * name.
 */
export const laterView = (record: {
  readonly off?: ReadonlyArray<Area>;
}): SchemaView | undefined => {
  const off = record.off ?? [];
  const still = off.filter((area) => !comesLater.includes(area));
  return still.length === off.length
    ? undefined
    : readSchema({ ...record, ...served(still) } as never);
};
