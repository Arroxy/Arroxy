// The web pages Arroxy points its users to, from the sidebar, About and the
// app menu.
// One list, so the window, the menu and a browser's page agree.
// `github` is the project's page, `donate` its own DONATE.md and `feedback`
// its issues, all at the one GitHub address; `website` is its site, and
// Discord's invite is the community's.  `telegram` is the channel, which
// takes comments.  `terms` is the project's page at its Terms, which the
// page a person reads before the first download links to.  `cookiesFile` is yt-dlp's own help on
// making a cookies.txt file, whose makers keep its list of browser extensions.

export const APP_LINKS = {
  github: "https://github.com/Arroxy/arroxy",
  website: "https://arroxy.com",
  discord: "https://discord.gg/ueGvXwQH8y",
  telegram: "https://t.me/arroxy_app",
  donate: "https://github.com/Arroxy/arroxy/blob/main/DONATE.md",
  terms: "https://github.com/Arroxy/arroxy#terms",
  feedback: "https://github.com/Arroxy/arroxy/issues",
  cookiesFile: "https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp",
} as const;
