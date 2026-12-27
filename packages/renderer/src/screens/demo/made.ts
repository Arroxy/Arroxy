// The records a demonstration's parts are fed, with only what the parts read
// of them.  Each is checked against the contract's own type all the same: a
// field or a code the contract renames or drops fails the type check here,
// instead of a loop drawing nothing in a release.
import type { UnknownCode } from "@arroxy/contract/codec";

/** `T` with any of its fields left out, at any depth, and its ids written as plain strings; a code must still be one the contract has (`UnknownCode`, which a newer core's reads as, no plain string is). */
export type Partly<T> = unknown extends T
  ? T
  : T extends typeof UnknownCode.Type
    ? T
    : T extends string
      ? // Only a brand's strings have a key of their own.
        keyof T extends keyof string
        ? T
        : string
      : T extends number
        ? number
        : T extends boolean | null | undefined
          ? T
          : T extends ReadonlyArray<infer U>
            ? ReadonlyArray<Partly<U>>
            : { readonly [K in keyof T]?: Partly<T[K]> | undefined };

/** `part` as the whole record the parts ask for. */
export const made = <T>(part: Partly<T>): T => part as unknown as T;
