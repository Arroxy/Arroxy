// Whether the app asks its core to import old Arroxy's settings.

/**
 * The core's arguments that ask a database its start creates to import old
 * Arroxy's settings from old Arroxy's usual folders (`oldArroxyPlaces` in
 * `@arroxy/os/oldArroxy`): only from a user's app, which runs from no checkout,
 * on the user's own data folder.  So no dev or test app's core, nor one on
 * a folder `--data` or `ARROXY_DATA` names, reads a real user's old Arroxy.
 */
export const oldArroxyArgs = (o: {
  readonly checkout: string | undefined;
  readonly ownDataFolder: boolean;
}): ReadonlyArray<string> => (o.checkout === undefined && o.ownDataFolder ? ["--old-arroxy"] : []);
