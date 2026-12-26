import * as fs from "node:fs";

/**
 * A downloader's arguments with the links of the file they name (`flag`) at
 * their end, as the tool takes them, for a test's stand-in to read.  Throws for a
 * link among the arguments themselves, which other users of a computer can read.
 */
export const givenLinks = (
  args: ReadonlyArray<string>,
  flag: "--batch-file" | "--input-file",
): ReadonlyArray<string> => {
  const shown = args.find((a) => /^https?:/i.test(a));
  if (shown !== undefined) throw new Error(`a link on the command line: ${shown}`);
  const at = args.indexOf(flag);
  return at < 0
    ? args
    : [
        ...args.toSpliced(at, 2),
        ...fs
          .readFileSync(args[at + 1]!, "utf8")
          .split("\n")
          .filter((l) => l !== ""),
      ];
};
