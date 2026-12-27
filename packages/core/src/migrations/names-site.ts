// The search a device's names go to (DeviceW's `namesOn`); NULL is the one
// Arroxy ships.
export const namesSite: ReadonlyArray<string> = [
  `ALTER TABLE settings_devices ADD COLUMN names_on TEXT`,
];
