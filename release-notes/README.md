# Release notes

What's new shows each person what changed since the release they last saw, so a change many people will notice gets a note, written in the change's own branch.

## Writing one

Add one file to `release-notes/next/`, named `<slug>.<kind>.txt`: a kebab-case slug unique to the change (the branch name without its `fix/`, such as `explore-zoom`) and a kind:

| Kind        | Shown under    | Content                                                           |
| ----------- | -------------- | ----------------------------------------------------------------- |
| `highlight` | Highlights     | A lead-in on the first line, then one or two sentences            |
| `fix`       | Fixes          | One or two sentences                                              |
| `note`      | Good to know   | One or two sentences                                              |
| `intro`     | Above them all | News about the whole release, a paragraph of one or two sentences |

The file is plain text: every client shows it as it is, so it holds no heading, bullet, bold, code or link markup and no `{`, `}` or `<`, which a catalog reads as a placeholder or a tag. Say what the person sees, in the app's own words (the glossary's), with no internals. Example, `explore-zoom.fix.txt`:

```
Explore remembers your zoom after a restart.
```

A branch that reworks a change not released yet edits that change's file instead of adding another; once its version's notes are assembled and before it is tagged, it edits their words in the core's catalog source instead. A fix gets a note only when many people would notice it; one without a note is counted among the smaller fixes (below, How much a release tells).

## How much a release tells

About seven highlights is the measure, and at most ten fixes are named, the ones people notice. After them the release's page says "Plus more than N smaller fixes.", with the list of all its commits folded under it.

An earlier release's notes live on: someone who updates past several releases gets them all, and someone who comes from old Arroxy gets every release's highlights in one list, above the running version's own fixes and notes. So once a release is out, cut from its notes in the core's catalog what a later one made untrue, and what only its first users needed, such as its `intro`. That changes nothing in the published release.

A highlight that is news only to people of an earlier release, because old Arroxy did it too, takes `"oldArroxyHad": true` beside its kind in `packages/core/src/release-notes.json`, and someone who comes from old Arroxy isn't told it.

## Releasing

`node scripts/release-notes.ts release <version>` puts every file of `release-notes/next/` into the version's structure at the top of `packages/core/src/release-notes.json` and its words into the core's catalog (`packages/core/src/locales`), which the core ships, and deletes them. Read them over, mark each highlight of something old Arroxy did too with `"oldArroxyHad": true` in that structure (above, Writing one), and commit them with the release. The words are then pending for the translation pipeline: `pnpm i18n all <language> --run` translates them, as it does any catalog's new strings (the release calls no model), and the release build refuses the version while one waits (`pnpm i18n check --release`); a language the core is to ship notes in is then one more catalog imported in `packages/core/src/release-notes.ts`. `node scripts/release-notes.ts check` names each file that is malformed, and `pnpm check:static` runs it. A version is a release such as `1.2.0`: the script refuses a pre-release, whose changes are its release's notes. `node scripts/release-notes.ts check <version>` also refuses a version with no notes in the build, or a file still in `release-notes/next/`, whose note the tag would ship without; the release build runs it before it makes that version's draft. Such a file joins the version by hand: its note in the version's structure, its words in the catalog source, then `pnpm i18n build`; or it waits for the next release in a branch of its own.
