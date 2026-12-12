// Going back to old Arroxy: the steps for this install, which every client
// shows the same, as codes (the contract's `goBack`) with what each names.
// The core only explains: it downloads, installs and removes nothing, and
// the controls the steps name (Start at login, the `arroxy` command) are
// the person's to press.  Old Arroxy's last release is 0.7.4, and there is
// no other: each step that takes a file links that release's file for this
// install's kind.
//
// Why each step is there: old Arroxy installs where this one is, under the
// same app id, so what this one set up that names its path (the login
// item, the command) would start old Arroxy's program, and a package
// manager's next update would bring this one back; old Arroxy 0.7.4 offers
// this release on every start, holding that it showed it only in memory.

import { FLATPAK_ID, type Install } from "@arroxy/os/installKind";

/** Old Arroxy's last release, which going back installs. */
export const OLD_RELEASE = "https://github.com/Arroxy/Arroxy/releases/tag/v0.7.4";
const download = (file: string) => ({
  file,
  link: `https://github.com/Arroxy/Arroxy/releases/download/v0.7.4/${file}`,
});

export type GoBackStep = {
  readonly code: string;
  readonly params?: { readonly [k: string]: string };
};

/**
 * The steps, in the order a person takes them.  `old`: old Arroxy's
 * folder, when this core's database recorded it; `data`: this core's own;
 * `startsAtLogin`: whether this Arroxy starts at login now; `arch`: the
 * computer's, which picks the Mac's disk image.
 */
export const goBackSteps = (o: {
  readonly install: Install;
  readonly arch: string;
  readonly data: string;
  readonly old?: string;
  readonly startsAtLogin: boolean;
}): ReadonlyArray<GoBackStep> => {
  const i = o.install;
  const kind: ReadonlyArray<GoBackStep> =
    i.kind === "installer"
      ? [
          { code: "run_installer", params: download("Arroxy-win-x64-Setup.exe") },
          ...(i.winget
            ? [
                {
                  code: "winget_pin",
                  params: { command: "winget pin add --id AntonioOrionus.Arroxy" },
                },
              ]
            : []),
        ]
      : i.kind === "portable"
        ? [{ code: "download_portable", params: download("Arroxy-win-x64-Portable.exe") }]
        : i.kind === "scoop"
          ? [
              { code: "scoop_uninstall", params: { command: "scoop uninstall arroxy" } },
              { code: "download_portable", params: download("Arroxy-win-x64-Portable.exe") },
            ]
          : i.kind === "mac_app" || i.kind === "mac_not_moved"
            ? [
                ...(i.kind === "mac_app" && i.homebrew
                  ? [
                      {
                        code: "brew_uninstall",
                        params: { command: "brew uninstall --cask arroxy" },
                      },
                    ]
                  : []),
                {
                  code: "replace_app",
                  params: download(`Arroxy-mac-${o.arch === "arm64" ? "arm64" : "x64"}.dmg`),
                },
              ]
            : i.kind === "appimage"
              ? [{ code: "replace_appimage", params: download("Arroxy-linux-x64.AppImage") }]
              : i.kind === "tarball"
                ? [{ code: "unpack_tarball", params: download("Arroxy-linux-x64.tar.gz") }]
                : i.kind === "flatpak"
                  ? [
                      // Its own repository leads to this release now, and flatpak
                      // won't install a ref another remote installed, so this
                      // one goes first, its saved data staying; the mask is the
                      // user installation's, where both live.
                      {
                        code: "flatpak_uninstall",
                        params: { command: `flatpak uninstall --user ${FLATPAK_ID}` },
                      },
                      {
                        code: "flatpak_install",
                        params: {
                          ...download("Arroxy-linux-x64.flatpak"),
                          command:
                            'flatpak install --user "$(xdg-user-dir DOWNLOAD)/Arroxy-linux-x64.flatpak"',
                        },
                      },
                      {
                        code: "flatpak_mask",
                        params: { command: `flatpak mask --user ${FLATPAK_ID}` },
                      },
                    ]
                  : [{ code: "download", params: { link: OLD_RELEASE } }];
  return [
    o.old === undefined ? { code: "kept_somewhere" } : { code: "kept", params: { folder: o.old } },
    { code: "own_data", params: { folder: o.data } },
    ...(o.startsAtLogin ? [{ code: "turn_off_start_at_login" }] : []),
    // Only these kinds have the command (the shell's command.ts).
    ...(["installer", "mac_app", "tarball", "none"].includes(i.kind)
      ? [{ code: "remove_command" }]
      : []),
    { code: "quit_this" },
    ...kind,
    { code: "banner" },
    { code: "remove_this", params: { folder: o.data } },
  ];
};
