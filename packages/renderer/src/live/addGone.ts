/** What `getAdd` rejects with for an add the core doesn't have: removed, or never made. */
export class AddGone extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`No such add: ${key}`);
    this.key = key;
  }
}
