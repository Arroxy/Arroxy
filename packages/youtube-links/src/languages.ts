// The languages YouTube shows its pages in, by its own codes, which its
// listings and pages take as they are written here: `iw` for Hebrew, `no`
// for Norwegian.  yt-dlp takes these alone and refuses any other
// (youtube/_base.py, `_SUPPORTED_LANG_CODES`, yt-dlp 2026.10.26).

/** YouTube's language codes, by what each language is called in English. */
export const youtubeLanguages: ReadonlyArray<string> = (
  "af sq am ar hy as az eu be bn bs bg my ca zh-CN zh-HK zh-TW hr cs da nl en en-GB en-IN et fil fi fr fr-CA " +
  "gl ka de el gu iw hi hu is id it ja kn kk km ko ky lo lv lt mk ms ml mr mn ne no or fa pl pt pt-PT pa ro ru " +
  "sr sr-Latn si sk sl es es-419 es-US sw sv ta te th tr uk ur uz vi zu"
).split(" ");
