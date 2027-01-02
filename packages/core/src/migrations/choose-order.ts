// The order a device's window shows the blocks of a download's choices in: a
// JSON array of their ids, NULL while the user changed none.
export const chooseOrder: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN choose_order TEXT",
];
