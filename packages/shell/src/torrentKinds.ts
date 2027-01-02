// What of torrents a system can hand the app to open, as the systems name
// it: magnet links and torrent files.  The Mac app and the Flatpak say so
// for themselves (package/config.ts, package/flatpak.ts), as nobody could
// choose them otherwise, but only once a release serves torrents: where no
// app was chosen, a system may give them to any that says it opens them.

/** A magnet link's scheme. */
export const MAGNET = "magnet";

/** Each kind's MIME type, as a desktop entry names it. */
export const MIME = {
  magnet: `x-scheme-handler/${MAGNET}`,
  torrent: "application/x-bittorrent",
} as const;

/** The MIME types as the value of a desktop entry's `MimeType`. */
export const MIME_LINE = Object.values(MIME)
  .map((m) => `${m};`)
  .join("");

/** What a macOS bundle's Info.plist says of both: it can open them, after any app made for them. */
export const MAC_KINDS = {
  CFBundleURLTypes: [
    { CFBundleURLName: "Magnet link", CFBundleTypeRole: "Viewer", CFBundleURLSchemes: [MAGNET] },
  ],
  CFBundleDocumentTypes: [
    {
      CFBundleTypeName: "Torrent",
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: "Alternate",
      LSItemContentTypes: ["org.bittorrent.torrent"],
    },
  ],
  // Another app's type, named here for a Mac that has none of those.
  UTImportedTypeDeclarations: [
    {
      UTTypeIdentifier: "org.bittorrent.torrent",
      UTTypeDescription: "Torrent",
      UTTypeConformsTo: ["public.data"],
      UTTypeTagSpecification: {
        "public.filename-extension": ["torrent"],
        "public.mime-type": [MIME.torrent],
      },
    },
  ],
} as const;
