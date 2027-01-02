// The profiles a device keeps on the download bar beside its own: a JSON array
// of their keys, in the order pinned, NULL for those Arroxy ships.
export const quickProfiles: ReadonlyArray<string> = [
  "ALTER TABLE settings_devices ADD COLUMN quick_profiles TEXT",
];
