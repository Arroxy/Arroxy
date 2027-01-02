// What the browser extension's sign-ins need.
//
// `tasks_adds.place`: where an add of its came from (extensionSignIns.ts,
// `Held.place`); NULL where it didn't say.  `account_yes`: the sites where the
// person said that what an add downloads may go out as their account though the
// core would ask first (spending.ts), a JSON list of the sign-ins it was said
// of, each by `Credential.surely`, and by `Credential.account` too once one
// went out on that yes; NULL for none.
// `spending_asked`: what a download asks the person before it goes out signed in
// to `site`: the sign-in it showed, by `Credential.surely`, and why it asked
// (the contract's `AskedBecause`).  There until it goes out.
// `signins_extension`: a site's cookies, from the one place that holds it, the
// empty one once that was forgotten.
// `pressed` names the press that gave it.
export const extensionSignIns: ReadonlyArray<string> = [
  `ALTER TABLE tasks_adds ADD COLUMN place TEXT`,
  `ALTER TABLE tasks_adds ADD COLUMN account_yes TEXT CHECK (json_type(account_yes) = 'array')`,
  `CREATE TABLE signins_extension (
    site TEXT PRIMARY KEY,
    place TEXT NOT NULL,
    cookies TEXT NOT NULL CHECK (json_type(cookies) = 'array'),
    user_agent TEXT,
    pressed TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE spending_asked (
    task TEXT NOT NULL REFERENCES tasks_tasks (id) ON DELETE CASCADE,
    site TEXT NOT NULL,
    account TEXT NOT NULL,
    because TEXT NOT NULL,
    PRIMARY KEY (task, site)
  ) STRICT, WITHOUT ROWID`,
];
