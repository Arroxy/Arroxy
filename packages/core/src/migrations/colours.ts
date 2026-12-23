// What a device changes of its theme's colours: the contrast and the hue of
// its own accent, each NULL while the user hasn't picked one.
export const colours: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN contrast TEXT",
  "ALTER TABLE settings_devices ADD COLUMN accent INTEGER",
];
