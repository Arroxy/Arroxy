// What a button gives back as it is pressed: what it does and what to, in
// Telegram's 64 bytes.  It holds no call and no value of its own, since a
// message stays in the chat for years: each is looked up again in the records
// as it is pressed (chat.ts).

import { createHash } from "node:crypto";

export interface Button {
  readonly label: string;
  readonly data: string;
}
export type Rows = ReadonlyArray<ReadonlyArray<Button>>;

const SEPARATOR = ":";
export const dataOf = (...parts: ReadonlyArray<string | number>): string => parts.join(SEPARATOR);
export const partsOf = (data: string): ReadonlyArray<string> => data.split(SEPARATOR);

/** A name for a key of any length, such as a profile's, short enough for a button; whoever reads it looks for the key that has it. */
export const shortOf = (key: string): string =>
  createHash("sha256").update(key).digest("base64url").slice(0, 8);

/** Buttons side by side, `wide` in a row. */
export const inRows = (buttons: ReadonlyArray<Button>, wide: number): Rows =>
  Array.from({ length: Math.ceil(buttons.length / wide) }, (_, i) =>
    buttons.slice(i * wide, (i + 1) * wide),
  );
/** The one of several that is on. */
export const ticked = (on: boolean, label: string): string => (on ? `✓ ${label}` : label);
