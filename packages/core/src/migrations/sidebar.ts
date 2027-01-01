// The order a device's sidebar lists its screens in, and which of its entries
// it hides: a JSON array of their ids each, NULL while the user changed none.
export const sidebar: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN sidebar_order TEXT",
  "ALTER TABLE settings_devices ADD COLUMN sidebar_hidden TEXT",
];
