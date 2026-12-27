// A text file a person gives, as text.  Browser-safe.

// The encoding its first bytes say, by the mark UTF-16 starts with.
const encodingOf = (bytes: Uint8Array) => {
  const starts = (a: number, b: number) => bytes[0] === a && bytes[1] === b;
  return starts(0xff, 0xfe) ? "utf-16le" : starts(0xfe, 0xff) ? "utf-16be" : "utf-8";
};

/**
 * A text file's bytes as text: UTF-8, or UTF-16 where they start with its byte
 * order mark, as Excel's Unicode text and Windows PowerShell's `>` save it;
 * the mark left out.
 */
export const textOf = (bytes: Uint8Array): string =>
  new TextDecoder(encodingOf(bytes)).decode(bytes);

/**
 * Whether `textOf` reads every letter: not so for a picture, nor for a text in
 * a computer's old encoding, as Excel's plain CSV on Windows is, which nothing
 * in it names.
 */
export const isReadable = (bytes: Uint8Array): boolean => {
  try {
    return !new TextDecoder(encodingOf(bytes), { fatal: true }).decode(bytes).includes("\0");
  } catch {
    return false;
  }
};
