// The side of Explore's page a device's Downloads panel stands on, and whether
// it stands beside the page or over it, each NULL while the user hasn't picked
// one.
export const downloadsSide: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN downloads_side TEXT",
  "ALTER TABLE settings_devices ADD COLUMN downloads_position TEXT",
];
