// The search of what the videos a person has say, which the Transcripts screen shows
// and the Library's own search leads to.

/** The things a search for `text` finds, by a name, a transcript or a description: those with a transcript, and the downloads that could get one, never a document. */
export const saying = (text: string) => ({
  _tag: "item",
  where: {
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

/** The lists the Transcripts screen shows without a search. */
export type Show = "with" | "without";
type Last = { readonly words: string; readonly show: Show | undefined };
let last: Last = { words: "", show: undefined };
/** What was typed and shown last on the Transcripts screen, which it opens with again until the window closes. */
export const lastSearch = (): Last => last;
/** Has the Transcripts screen open with this. */
export const keepSearch = (to: Last) => {
  last = to;
};
