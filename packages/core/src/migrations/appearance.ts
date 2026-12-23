// How a device's windows look: the theme it takes while light and while dark,
// each NULL while the user hasn't picked one.
export const appearance: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN light_theme TEXT",
  "ALTER TABLE settings_devices ADD COLUMN dark_theme TEXT",
];
