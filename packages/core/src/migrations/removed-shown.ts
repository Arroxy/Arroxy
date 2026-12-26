// The window now says that a device's profile was removed (settings.ts,
// `removedNotices`).  The marks kept until then go: most are old, and nobody
// could dismiss them in the window.
export const removedShown: ReadonlyArray<string> = [
  "UPDATE settings_devices SET removed_profile = NULL, removed_at = NULL",
];
