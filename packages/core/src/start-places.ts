// The folders a computer starts things from by itself: at sign-in, on a timer,
// or as a shell opens. A site names the files Arroxy saves, so none is ever
// saved in one (ARCHITECTURE.md, Choices, profiles and settings, "No download goes
// where the computer starts things from").

// Each by its last folders, in lower case: at any depth, wherever the home or
// the drive above them is.
const places: ReadonlyArray<ReadonlyArray<string>> = [
  // macOS
  "library/launchagents",
  "library/launchdaemons",
  "library/startupitems",
  // Windows: what starts at sign-in, the user's commands and PowerShell's profile
  "start menu/programs/startup",
  "microsoft/windowsapps",
  "windows/system32/tasks",
  "windowspowershell",
  "documents/powershell",
  // Linux: desktops, systemd, D-Bus and cron
  ".config/autostart",
  ".config/autostart-scripts",
  ".kde/autostart",
  ".kde4/autostart",
  ".config/plasma-workspace",
  ".config/environment.d",
  ".config/systemd",
  ".local/share/systemd",
  "lib/systemd",
  ".local/share/applications",
  ".local/share/dbus-1",
  "var/spool/cron",
  "var/at",
  "usr/lib/cron",
  // Shells that read every file of a folder
  ".config/fish",
  ".config/powershell",
  ".bashrc.d",
  ".zshrc.d",
  ".profile.d",
  ".oh-my-zsh",
].map((p) => p.split("/"));

/**
 * Whether the absolute path `folder` is such a place or inside one, in any
 * case, as Windows and macOS open it, on every OS: a share or a drive may be
 * another computer's.
 */
export const startsThings = (folder: string): boolean => {
  const parts = folder
    .split(/[\\/]+/)
    .filter((p) => p !== "")
    // Windows opens `Startup.` and `Startup::$INDEX_ALLOCATION` as `Startup`.
    .map((p) =>
      p
        .replace(/(?<=.):.*$/s, "")
        .replace(/(?<=[^. ])[. ]+$/, "")
        .normalize("NFC")
        .toLowerCase(),
    );
  // The system's own settings, `/private/etc` where macOS keeps them.
  if (folder.startsWith("/") && parts[parts[0] === "private" ? 1 : 0] === "etc") return true;
  return places.some((place) =>
    parts.some((_, i) => place.every((name, j) => parts[i + j] === name)),
  );
};
