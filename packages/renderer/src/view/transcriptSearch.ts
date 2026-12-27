// The search of what downloaded videos say, which the Transcripts screen shows
// and the Library's own search leads to.

/** The results a search for `text` finds: whatever Downloads still shows, but what is deleted and what says nothing, such as a document. */
export const saying = (text: string) => ({
  _tag: "result",
  where: {
    text,
    kind: ["video", "audio", "subtitles", "transcript"],
    state: ["present", "offline", "being_made", "not_found"],
  },
});

/** The results whose transcripts say `text`, whatever their names and descriptions hold. */
export const spoken = (text: string) => ({
  _tag: "result",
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
