// The search of what the videos a person has say, which the Transcripts screen shows
// and the Library's own search leads to.

/** The things a search for `text` finds, by a name, a transcript or a description: those with a transcript, and the downloads that could get one, never a document; `from`: a filter more. */
export const saying = (text: string, from: object = {}) => ({
  _tag: "item",
  where: {
    ...from,
    text,
    textIn: ["name", "transcript", "description"],
    transcript: ["kept", "none"],
  },
});

/** The things whose transcripts say `text`, whatever their names and descriptions hold. */
export const spoken = (text: string) => ({
  _tag: "item",
  where: { text, textIn: ["transcript"] },
});

let last = "";
/** What was typed last on the Transcripts screen, which it opens with again until the window closes. */
export const lastSearch = (): string => last;
/** Has the Transcripts screen open with this search. */
export const keepSearch = (words: string): void => {
  last = words;
};
