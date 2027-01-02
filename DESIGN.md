---
version: alpha
name: Arroxy
description: >-
  A dense, quiet desktop tool for downloading: neutral chrome, colour spent on
  what a download is doing and what needs the user.
  Light values use the plain
  names; dark values end in -dark. They are the colours of Arroxy's own theme;
  packages/client/src/themes.ts makes them and every other theme's, and a test
  keeps the two equal.
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.145 0 0)"
  card: "oklch(1 0 0)"
  card-foreground: "oklch(0.145 0 0)"
  popover: "oklch(1 0 0)"
  popover-foreground: "oklch(0.145 0 0)"
  primary: "oklch(0.52 0.17 262)"
  primary-hover: "oklch(0.46 0.17 262)"
  primary-foreground: "oklch(0.985 0 0)"
  success: "oklch(0.51 0.14 155)"
  warning: "oklch(0.54 0.14 60)"
  warning-foreground: "oklch(0.985 0 0)"
  layer-defaults: "oklch(0.5 0.09 210)"
  layer-profile: "oklch(0.5 0.22 293)"
  layer-builtin: "oklch(0.5 0.22 325)"
  site: "oklch(0.5 0.22 293)"
  secondary: "oklch(0.97 0 0)"
  secondary-foreground: "oklch(0.205 0 0)"
  muted: "oklch(0.97 0 0)"
  muted-foreground: "oklch(0.5 0 0)"
  accent: "oklch(0.97 0 0)"
  accent-foreground: "oklch(0.205 0 0)"
  destructive: "oklch(0.52 0.215 27.325)"
  border: "oklch(0.922 0 0)"
  input: "oklch(0.922 0 0)"
  field: "oklch(0.65 0 0)"
  ring: "oklch(0.52 0.17 262)"
  sidebar: "oklch(0.985 0 0)"
  sidebar-foreground: "oklch(0.145 0 0)"
  sidebar-primary: "oklch(0.52 0.17 262)"
  sidebar-primary-foreground: "oklch(0.985 0 0)"
  sidebar-accent: "oklch(0.97 0 0)"
  sidebar-accent-foreground: "oklch(0.205 0 0)"
  sidebar-border: "oklch(0.922 0 0)"
  sidebar-ring: "oklch(0.52 0.17 262)"
  update: "oklch(0.923 0.027 262)"
  background-dark: "oklch(0.145 0 0)"
  foreground-dark: "oklch(0.985 0 0)"
  card-dark: "oklch(0.205 0 0)"
  card-foreground-dark: "oklch(0.985 0 0)"
  popover-dark: "oklch(0.205 0 0)"
  popover-foreground-dark: "oklch(0.985 0 0)"
  primary-dark: "oklch(0.68 0.15 262)"
  primary-hover-dark: "oklch(0.74 0.13 262)"
  primary-foreground-dark: "oklch(0.16 0.02 262)"
  success-dark: "oklch(0.72 0.15 155)"
  warning-dark: "oklch(0.78 0.14 75)"
  warning-foreground-dark: "oklch(0.2 0.03 65)"
  layer-defaults-dark: "oklch(0.78 0.13 200)"
  layer-profile-dark: "oklch(0.74 0.15 293)"
  layer-builtin-dark: "oklch(0.76 0.19 325)"
  site-dark: "oklch(0.74 0.15 293)"
  secondary-dark: "oklch(0.269 0 0)"
  secondary-foreground-dark: "oklch(0.985 0 0)"
  muted-dark: "oklch(0.269 0 0)"
  muted-foreground-dark: "oklch(0.708 0 0)"
  accent-dark: "oklch(0.269 0 0)"
  accent-foreground-dark: "oklch(0.985 0 0)"
  destructive-dark: "oklch(0.704 0.191 22.216)"
  border-dark: "oklch(1 0 0 / 10%)"
  input-dark: "oklch(1 0 0 / 15%)"
  field-dark: "oklch(0.5 0 0)"
  ring-dark: "oklch(0.68 0.15 262)"
  sidebar-dark: "oklch(0.205 0 0)"
  sidebar-foreground-dark: "oklch(0.985 0 0)"
  sidebar-primary-dark: "oklch(0.68 0.15 262)"
  sidebar-primary-foreground-dark: "oklch(0.16 0.02 262)"
  sidebar-accent-dark: "oklch(0.269 0 0)"
  sidebar-accent-foreground-dark: "oklch(0.985 0 0)"
  sidebar-border-dark: "oklch(1 0 0 / 10%)"
  sidebar-ring-dark: "oklch(0.68 0.15 262)"
  update-dark: "oklch(0.316 0.048 262)"
typography:
  title-lg:
    fontFamily: Inter Variable
    fontSize: 18px
    fontWeight: 600
    lineHeight: 28px
  title-md:
    fontFamily: Inter Variable
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
  body-md:
    fontFamily: Inter Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  label-md:
    fontFamily: Inter Variable
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  body-sm:
    fontFamily: Inter Variable
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  label-sm:
    fontFamily: Inter Variable
    fontSize: 11px
    fontWeight: 500
    lineHeight: 16px
  data:
    fontFamily: Inter Variable
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    fontFeature: '"tnum"'
  code:
    fontFamily: ui-monospace
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  full: 9999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  gutter: 16px
  control: 32px
  control-sm: 28px
  control-xs: 24px
  row: 48px
  row-compact: 36px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 32px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.primary-foreground}"
  badge-needs-you:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.warning-foreground}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
  badge-finished:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
  progress-bar:
    backgroundColor: "{colors.primary}"
    rounded: "{rounded.full}"
    height: 4px
  page:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
  page-secondary-text:
    backgroundColor: "{colors.background}"
    textColor: "{colors.muted-foreground}"
  page-link:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
  page-done:
    backgroundColor: "{colors.background}"
    textColor: "{colors.success}"
  page-needs-you:
    backgroundColor: "{colors.background}"
    textColor: "{colors.warning}"
  page-layer-defaults:
    backgroundColor: "{colors.background}"
    textColor: "{colors.layer-defaults}"
  page-layer-profile:
    backgroundColor: "{colors.background}"
    textColor: "{colors.layer-profile}"
  page-layer-builtin:
    backgroundColor: "{colors.background}"
    textColor: "{colors.layer-builtin}"
  page-site:
    backgroundColor: "{colors.background}"
    textColor: "{colors.site}"
  page-error:
    backgroundColor: "{colors.background}"
    textColor: "{colors.destructive}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
  card-secondary-text:
    backgroundColor: "{colors.card}"
    textColor: "{colors.muted-foreground}"
  popover:
    backgroundColor: "{colors.popover}"
    textColor: "{colors.popover-foreground}"
  popover-secondary-text:
    backgroundColor: "{colors.popover}"
    textColor: "{colors.muted-foreground}"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
  row-hover:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-foreground}"
  muted-fill:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.muted-foreground}"
  sidebar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.sidebar-foreground}"
  sidebar-secondary-text:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.muted-foreground}"
  sidebar-mark:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.sidebar-primary}"
  sidebar-primary-fill:
    backgroundColor: "{colors.sidebar-primary}"
    textColor: "{colors.sidebar-primary-foreground}"
  sidebar-item-active:
    backgroundColor: "{colors.sidebar-accent}"
    textColor: "{colors.sidebar-accent-foreground}"
  update-bar:
    backgroundColor: "{colors.update}"
    textColor: "{colors.foreground}"
  update-item-failed:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.destructive}"
  page-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.foreground-dark}"
  page-secondary-text-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.muted-foreground-dark}"
  page-link-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.primary-dark}"
  page-done-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.success-dark}"
  page-needs-you-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.warning-dark}"
  page-layer-defaults-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.layer-defaults-dark}"
  page-layer-profile-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.layer-profile-dark}"
  page-layer-builtin-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.layer-builtin-dark}"
  page-site-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.site-dark}"
  page-error-dark:
    backgroundColor: "{colors.background-dark}"
    textColor: "{colors.destructive-dark}"
  card-dark:
    backgroundColor: "{colors.card-dark}"
    textColor: "{colors.card-foreground-dark}"
  card-secondary-text-dark:
    backgroundColor: "{colors.card-dark}"
    textColor: "{colors.muted-foreground-dark}"
  popover-dark:
    backgroundColor: "{colors.popover-dark}"
    textColor: "{colors.popover-foreground-dark}"
  popover-secondary-text-dark:
    backgroundColor: "{colors.popover-dark}"
    textColor: "{colors.muted-foreground-dark}"
  button-secondary-dark:
    backgroundColor: "{colors.secondary-dark}"
    textColor: "{colors.secondary-foreground-dark}"
  row-hover-dark:
    backgroundColor: "{colors.accent-dark}"
    textColor: "{colors.accent-foreground-dark}"
  muted-fill-dark:
    backgroundColor: "{colors.muted-dark}"
    textColor: "{colors.muted-foreground-dark}"
  sidebar-dark:
    backgroundColor: "{colors.sidebar-dark}"
    textColor: "{colors.sidebar-foreground-dark}"
  sidebar-secondary-text-dark:
    backgroundColor: "{colors.sidebar-dark}"
    textColor: "{colors.muted-foreground-dark}"
  sidebar-mark-dark:
    backgroundColor: "{colors.sidebar-dark}"
    textColor: "{colors.sidebar-primary-dark}"
  sidebar-primary-fill-dark:
    backgroundColor: "{colors.sidebar-primary-dark}"
    textColor: "{colors.sidebar-primary-foreground-dark}"
  sidebar-item-active-dark:
    backgroundColor: "{colors.sidebar-accent-dark}"
    textColor: "{colors.sidebar-accent-foreground-dark}"
  update-bar-dark:
    backgroundColor: "{colors.update-dark}"
    textColor: "{colors.foreground-dark}"
  update-item-failed-dark:
    backgroundColor: "{colors.sidebar-dark}"
    textColor: "{colors.destructive-dark}"
  button-primary-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.primary-foreground-dark}"
  button-primary-hover-dark:
    backgroundColor: "{colors.primary-hover-dark}"
    textColor: "{colors.primary-foreground-dark}"
  badge-needs-you-dark:
    backgroundColor: "{colors.warning-dark}"
    textColor: "{colors.warning-foreground-dark}"
  badge-finished-dark:
    backgroundColor: "{colors.muted-dark}"
    textColor: "{colors.foreground-dark}"
  task-row:
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 48px
  field:
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
  choice-track:
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 32px
---

# Arroxy's design

How Arroxy's screens look and why, for anyone changing the renderer or the phone web app.
The values above are the tokens, their colours those of Arroxy's own theme (Themes, below).
A test fails when a colour differs from the one `packages/client/src/themes.ts` makes, or the corner radius from `packages/renderer/src/index.css`, so a token changes here first, with its reason.
This file says how a screen should look.

## Overview

**Arroxy is a tool, used daily.**
People open it to get a job done: paste links, watch them arrive, answer what it asks, find the files.
So a screen is first a working product of its kind: someone who has used a download manager or a mail app should know where everything is.
Familiar beats clever.
Controls are the standard ones (shadcn on Base UI, from `src/components/ui`), never invented for flavour.

**Dense, not cramped.**
Many rows, small type, little decoration:

- a task row is 48 px tall (a 36 px thumbnail with 6 px above and below); a plain list row is 36 px; a settings row is its name with a line or two under it saying what it does, 12 px above and below;
- at the default window (1100×760) with the add panel closed, the queue shows at least 10 task rows; with the add panel open after one pasted link, at least 6;
- a control is no taller than its neighbours in the same row.

**Simple by default, complete one click away.**
Everyday controls show on the screen; the rest is one click away, in a popover, a "…" menu or an Options panel, never two clicks.

**It follows the computer.**
Light or dark follows the system setting until the user picks one in Settings, Appearance.
What the system draws of the app (its menus, its dialogs, the window's buttons) follows that pick too, and so does the look a site in Explore is told: a white title bar on a dark window read as a fault.
What the browser draws itself (scrollbars, native selects, date and colour pickers, autofill) stays native and follows it through `color-scheme`: `light` on `:root`, `dark` under `.dark`; a scrollbar takes the theme's colours too (Components).

## Colors

**A quiet neutral shell, with colour spent on state and data.**
The sidebar, toolbars, borders and text are greys; colour appears only where it means something: the action to take, what is selected, and what each download is doing.
No colour carries meaning alone: each state also has its icon and its words.

**Neutrals.**
White (light) or near-black (dark) for the page; a second, slightly different grey for the sidebar, so the navigation reads as its own layer; muted grey for secondary text, hints and resting states.

**Themes.**
A theme is four colours: a page and an accent for light, and a page and an accent for dark.
Every other token follows from them by one rule (`packages/client/src/themes.ts`), so a theme can't draw a word too faint to read, its meanings stay apart, and a new one is four colours to choose.

- The user picks the theme for light and the theme for dark apart, since a warm page by day and a deep one at night is a common wish.
- Arroxy's own theme is the values above and what a new install opens in. This file describes it: where it says primary blue, another theme has its accent, and where it says white or near-black, its page.
- Grounds, borders and text take the page's hue at fixed steps of lightness, so every surface keeps its place; light's quiet text alone stays a plain grey, which reads best there.
- Graphite's accent is a grey, near black in light and near white in dark: with the blue it had, it was hard to tell from Arroxy's own theme.
  Colour can't show there what is selected or can be pressed, so the greys raised off the page (a selected or pointed-at row, a quiet button, a bar's track) are a deeper step in light than in other themes.
  In every theme what is selected also has its ring, its weight or a tick, and a link in the accent's colour its underline, at rest too.
  Glass draws its light from the accent's hue alone, which a grey keeps, so with glass on Graphite has the blue light and the coloured main button of Arroxy's own theme.
- Red, amber and green keep their hue in every theme, so failed, needs you and done never change colour.
- A layer's colour (teal, violet, fuchsia) gives way where the accent takes its hue: it takes the blue the accent left, or, for an accent of the user's own, the first of a short list of blues, violets and teals, then rose, that can still be told from the rest.
- A coloured word gets darker, or lighter in dark, until it reaches 4.5:1 on every ground the screens draw it on, a selected row's tint included; that is why light green (0.515) and light amber (0.54) are a little darker than their fills would need.
- **Contrast** has five steps, Softest to Strongest, and moves words, borders and what counts as readable, never a hue.
  Every step keeps the floor below, since a step that broke it would be a setting that makes Arroxy hard to read; Strongest takes quiet words to 7:1.
- **An accent of the user's own** takes the theme's place in light and in dark, by its hue alone: how light and strong it is belongs to the mode, so any hue reads.
  Red, amber and green aren't offered: they mean failed, needs you and done.
- A screen names tokens, never a colour of its own: a fixed colour is right in one theme of eight.

**Glass.**
A window can be made of glass, from Off through Soft and Medium to Maximum (Settings, Appearance), one setting for every theme: panels let through the light or the sky that lies behind them, with a lit edge and a wash of colour.
Off is the flat window this file describes, and every rule here that glass breaks (no blur, no glow, neutral grounds, nothing moving by itself) holds there whole.

- Until the user moves the slider, Aurora stands at Maximum and every other theme at Off: glass is what Aurora is made of, and a choice elsewhere.
- **Aurora** is old Arroxy's look: a moving sky behind the window, northern lights in dark and a sunny sea in light. It is the only theme that moves; behind any other's glass lies a still, soft light in hues around its accent, none of them red or amber, or, on a warm page as Sand's, in the page's own pale tone.
- A surface says what it is on glass with `data-ground` (`index.css`, Glass). Glass never lies on glass, since a second pane shows nothing more, and what floats above the page (a menu, a dialog, a toast) stays solid, so nothing is read through two panes.
- No `backdrop-filter`: it blurs again for every frame in which anything on the page moves, and took more of the graphics card than the sky. A still light is too soft to need a blur, and the sky blurs itself behind each pane, once for each of its pictures. A dialog dims the glass window under it and doesn't blur it.
- Words keep the contrast floor against the hardest spot that can show through, which `themes.ts` counts in; so glass moves words' colours a little, and Contrast's Strongest has none.
  A chip or button tinted in its own words' colour has a solid ground on glass: over light those words would end near black or white.
- A main button's gradient runs under the whole of its shape, its ▾ included: two gradients side by side read as two buttons.
  Under the pointer it goes darker in both modes, since its words are white in both.
- **It gives way by itself.** Glass and the sky are the graphics card's work.
  Where none draws, or while the system asks for less transparency or more contrast, the window is flat, the choice is kept, and the Glass row says why.
  So too in Aurora alone where the driver refuses the sky or it would take more of the card than its share: another theme's still light costs the card nothing.
  The sky is painted a few times a second and fades from one picture to the next; it first paints fewer pictures, then coarser ones, before it gives way, and stands still under reduced motion and in a window not in use.

**Primary blue** marks what to do, what is chosen and what is running now: the main button in an area, the selected item in the sidebar or a list, checked boxes, links, the focus ring, a resize line about to be grabbed, a running download's arrow and progress bar, and the ring that fills until Arroxy tries a site again.
It is never decoration: the ring counts down to something Arroxy does, as a progress bar does, though the task's own state stays grey.
One blue is enough because each use has its own shape: a filled button, a tinted row, a small arrow with a bar.
A hovered filled button goes darker in light and lighter in dark (`primary-hover`), away from the page: shadcn's fade to 80% let the page show through and dropped its words to 3.6:1, under the 4.5:1 its label needs.

- The sidebar's selected item uses the same blue: one meaning, one colour.
- The focus ring is primary blue in both themes, so a focused control is easy to find in dark too, as on macOS, where focus takes the accent colour.
  It stays at 3:1 or more against the page in both themes.

**The update's bar** has a ground of its own (`update`), the page tinted with primary blue (in Graphite, a grey further from the page), so it reads as Arroxy's own news and not as one more grey line of a list.
It is the one tinted surface of that size: it shows once per version and goes when closed.

**Download states.**
Each state of a task has one colour and one icon, the same in every view that draws a task (its queue row, its details).
A progress bar is blue while its task runs and grey in every other state.
(The tray icon is drawn in one colour by the OS, so it shows state by shape alone.)

| State                                                     | Colour              | Icon                                | Why                                                                                                       |
| --------------------------------------------------------- | ------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Needs you: a question, or a hold only the user can lift   | amber (`warning`)   | a raised hand                       | asks for attention without alarm; red is kept for failures, and blue would read as a button               |
| Failed                                                    | red (`destructive`) | a circle with "!"                   | it also sits under Needs you; red says it is broken, not just waiting for an answer                       |
| Downloading, or any running step                          | blue (`primary`)    | a down arrow, plus the progress bar | the one state that changes by the second; the accent blue, as macOS and Chrome draw progress              |
| Looking up: Arroxy asks the site what a link holds        | blue (`primary`)    | a magnifier                         | it moves, so it is blue, but nothing downloads yet, which a down arrow would say                          |
| Waiting: in line, held, cooling down                      | grey                | a clock                             | nothing to do; its line says when it moves                                                                |
| Looked up: a pasted link waiting for its paste's Download | grey                | a magnifier with a check            | found and ready, shown with its paste; nothing moves until the user downloads it, so it stays calm        |
| Paused                                                    | grey                | pause bars                          | the user stopped it; the icon says so                                                                     |
| Finished (the done state)                                 | grey                | a check in a circle                 | nothing to do; a list of finished downloads stays calm instead of becoming the loudest part of the screen |
| Cancelled                                                 | grey                | a cross in a circle                 | ended by the user; never the pause mark, which would say it can go on                                     |

A finished list's notice that it kept nothing (`nothing_kept`, `only_previews`, `entries_wrong_kind`), and a finished download's that its link lacked what was asked and Arroxy took what it had (`taken_as_served`), since a plain Finished would hide either,
shows on its row on a line under the state, as its words with the Info mark in the same grey as the state line, cut at the row's width; it changes neither the state's colour nor its icon.
In the table it stands in the status's cell in place of Finished, after the state's icon, in two to four words, or its own sentence where it has no such words, since a cell cuts a long one; the hint and a screen reader have the whole of it.
A fix it has is in the details.

A cancelled download's row reads dimmed: its title in `muted-foreground` at the normal weight and its picture faded to grey, so among the finished ones what finished stands out from what the user ended, which is most of a busy morning's rows; its state keeps its icon and words.

There is no separate "info" colour: a second blue can't be told from the primary on a 16 px icon.

**Green (`success`)** confirms something the user just did or checked: a sign-in that works, a test that passed.
Finished things at rest, a task or a step in its details, are grey with a check.

**Red text.**
Light red is dark enough (lightness 0.52) for a failed download's words to reach 4.5:1 on the selected row's blue tint (4.9:1), and 6:1 on white; shadcn's lighter red (0.577) fell to 3.8:1 on that tint.
Its chroma (0.215) is the most sRGB holds at that lightness.
A destructive button's red words, and a menu item's, sit on their own red tint, at most 15%, where they still reach 4.5:1 on the page, in a dialog and in a menu; a stronger tint pushed a dark theme's red towards pink to be read.

**No amber ground.**
Amber marks the state (the raised hand, the Needs you heading and count, a banner's icon) and never tints a pane, a question or a banner behind them: they sit on the screen's own ground.

**Amber text and badges.**
Light amber is dark enough (lightness 0.54) for amber words, such as the Needs you heading, to reach 4.5:1 on white and on a selected row.
`warning-foreground` is the text on an amber fill, such as the Needs you count: white on light amber (5:1), near-black on the dark theme's bright amber (8.9:1).

**The choices editor is calm: the pinned choices, then sections that fold.**
It leads with the choices pinned to its top, under the heading Pinned.
In a pane each choice is a field: its name, whose value it is, "…" and its pin over its control, as many side by side as fit, so the four starting pins take one line of a wide pane.
In Settings, whose pages are one narrow column, it is a row, the same parts on one line.
Why: on a wide window a row's name stood at one end and its narrow control at the other, and nothing told the eye they belonged together.
It starts with the three or four most people change, by what the download makes, so an audio download leads with its file type; a person adds and takes away their own, and the same pins hold in every editor, on every device.
A pin at a row's end, blue and filled while it holds, moves the row to the top, a starting one to its place there and any other after them, or back to its section; the focus goes with the row.
Once any pin is changed, a small button beside the heading goes back to the starting ones.
Under them stands every other choice in its section, such as Picture or Library (Settings has pages for these, below), with nothing to open before the sections themselves.
A section folds, and stays open or closed as the person left it, in every editor of that window (Settings remembers its own, below) and over a restart; one never touched is closed.
Why: all open, some forty rows take too long to scroll past; behind one door, no one saw what lay there; and which few matter differs from person to person.
Closed, its line in a pane says each choice and its value, as many as fit, then "+N"; those someone set come first, in their layer's colour, so few sections need opening. In Settings it says only what is set: the layer's word, then the names.
In a wide pane the sections stand in two columns, each read down, so one that opens moves only those under it.
A choice that can't matter here has no row, pinned or not: a video's download has no choices about lists, unless one of those is set on it, which then reads dimmed with its reason.
The filters on kind of media, size and language judge a video's own parts too, so one that is set shows undimmed.
The line of the layers, lowest first, is the key to the rows' colours: it stands under the search, over the rows it explains, and stays there while they scroll or the search narrows them.
A search stands on top, but where the screen has one of its own, such as Settings: it finds a choice by its name, a value or another word people use for it, one that does nothing now too, and shows the live row.
A question with one answer is one row, however many choices the core keeps for it: where subtitles go (as separate files, inside the video, both, or only in Transcripts) stands under Subtitles, which alone says that none come, and is gone while they are off.
Ruled out: a switch for each place, which read as able to contradict each other, and with both off left a language that downloads nothing.
A value that takes more than a menu (a range, a name pattern, languages) opens from the value, so every control stays one line high, and has one width, so their edges line up.
Why: a person who came to change the quality met sixty rows, each with a sentence and links of its own, and couldn't tell which mattered.

**Where a choice's value comes from.**
A choice row names its source in a word or two after its name ("Built in", "Your defaults", "Your change").
It marks it with a colour per layer, so a person can tell at a glance which layer set a value: Automatic (grey, `muted-foreground`), your defaults (teal, `layer-defaults`), a built-in profile's own value (fuchsia, `layer-builtin`), your changes to a profile (violet, `layer-profile`), and this download or the layer being edited (the primary blue).
In a file action's pane the action's own choices are blue too, named for the action ("Change container"), and a closed section's heading doesn't name them: they come with every such pane.
Three new hues because none of the download states' colours may stand for a layer, and a built-in's value and your changes to it must differ ("I don't like using the same colour"): teal, violet and fuchsia are the hues no download state uses, and green is kept for confirmations.
The words always come with the colour, never the colour alone.
Automatic, which most rows are, is said by no mark at all, so the rows someone set stand out.
The whole sentence ("Replaces Built in: 1080p", "Built into 1080p video") and what to do about it are in the row's "…" and in what a screen reader says of its control; a row with nothing to say or do has no "…".
Each layer colour reaches 4.5:1 as text on the page in both themes, so the same token colours the source words and the stripe at the start of a row (1 px) or a field (2 px).

**A site's profile is violet.**
Where the profile shown is a site's, the add bar's profile row, Watch's picker with its chip naming the site, the Per link button and the profile the Sites screen names for a site wear `site`, a violet ring and words.
Violet is the hue of your changes to a profile: both are a profile you chose to keep, while the primary blue marks this download and the actions, and a pick for this download only stays grey.
It is a token of its own holding `layer-profile`'s values, so the two can part without a search through every violet.
The words always come with it: the chip names the site, and so does the line under the add bar.

**What a profile asks stands on top, in amber.**
The choices a profile or Your defaults ask themselves, such as a profile set to ask for the HDR, are why a download waits: their rows stand together above the search, under one amber heading that says who asks ("Your profile asks"), with an amber stripe, and aren't repeated below.
What the question asks besides, as Choose first asks all it can, is marked nowhere: the person opened it to choose, and forty marks would say nothing.
Either way each row is filled with the core's suggestion and reads as any other: whose value that is, and "This download" in blue once the person picks another, until they put the suggestion back.
Amber stays a mark here too, never a row's ground, and marks nothing else in the editor.

**A choice that doesn't act reads dimmed.**
Where the core says a choice doesn't act on what the download makes (a height for audio only), its row's name turns `muted-foreground` and the core's reason ("Not used for audio only") follows under it; its stripe and control keep the value, which acts again once the download makes something it acts on.
Only a value someone set shows so: a choice that doesn't act and that nobody set has no row.
Grey words rather than lowered opacity, so the row still reaches 4.5:1.

**Fields** (a text field, a select) sit on the page's own background inside a `field` border, never on a grey fill: a grey field reads as disabled.
The border is 3:1 against the page in both themes (lightness 0.65 on white, 0.5 on the dark page), the floor for control borders; the lighter `input` grey is never the only thing that shows a control.
An unchecked switch, and a slider's track, is filled `field` too: the fill is the whole control, and `input` grey on white (1.2:1) made it read as disabled.
A slider's white handle has a `field` edge, since on a white page only its shadow would show it.
An unchecked checkbox is an empty box, a `field` border with no fill, and an unchecked radio an empty ring, a 2 px `field` border: an empty mark reads as a choice not yet made, where a filled grey box or dot read as one already made, or as disabled; a checked one fills `primary` with its mark.

**A slider's handle stays under the pointer** while it is dragged, whatever values the slider has. The value picked changes as the handle passes the middle between two, and once let go the handle glides to it, or under reduced motion just stands there.
A slider of few positions, as Glass and Contrast, marks each on its track; one of many, as a video's time, has no marks.
Trim's edges follow the pointer too, but stick to a chapter's start and stop a second from each other.
What a slider changes shows while it moves, but for two: Text size, whose words would move the slider from under the pointer, and the player's time, which would fetch the video at every place passed. They change once let go.
Why: a handle that stood still over a third of its track and then jumped felt stuck, and nothing showed where it could stop.

**Secondary text.**
Light muted grey is dark enough (lightness 0.5) to reach 4.5:1 on a muted bar and on the open row's blue tint, the strongest ground it sits on.

**No chart colours yet.**
Arroxy draws no charts.
The first chart adds its series colours here with reasons, and never reuses a state colour for a series.

**Contrast floor.**
Text 4.5:1, large text, icons, control borders and the focus ring 3:1, in both themes.
Thumbnails' placeholder tints are content, not chrome.
The frontmatter's `components` name every text-on-background pair the screens draw, light and dark, and the gate runs the design.md lint over them in every theme's colours: a pair under 4.5:1 or a broken token reference fails it.
A screen that draws text in a new pair adds it there; the lint checks the file, and axe the screens, in the states the screen journeys reach.

## Typography

**One family for the interface: Inter**, the variable font, bundled with the window (`@fontsource-variable/inter`, under the SIL Open Font Licence 1.1), until the user picks another in Settings, Appearance: the system's or, in the desktop app, any installed one.
The picked font goes in front of the language's own stack, so a letter it lacks is drawn as it would be without it.
A screen never names a font of its own: it would be the one part the user's pick doesn't reach.
It covers Latin, Cyrillic, Greek and Vietnamese, so eleven of release 1's sixteen languages look the same on every OS, for a few hundred KB.
The phone web app is the same renderer and gets the same font.
**Chinese, Japanese, Korean and Arabic use the system's own fonts**, through one stack per language on `:lang()` (`index.css`): Inter first for any Latin in the text, then that OS's named fonts for the script, before `system-ui`.
A language's own stack keeps Japanese glyph shapes Japanese, where one shared stack would draw them in Chinese shapes.
A mixed row, such as a Japanese title in a Latin list, shows two families, and that is accepted.
Every target OS ships fonts for those scripts; Noto for every script would cost 20 to 40 MB a download.
A language added later whose script Inter lacks adds its own `:lang()` stack in `index.css`, and a Traditional Chinese one its own stack apart from Simplified's.

**Numbers that change use tabular figures**, digits that all take the same width (`data`, `font-variant-numeric: tabular-nums`): sizes, speeds, times left, counts and percentages keep their width as they tick, so a column of speeds doesn't jitter.
Inter has tabular figures, and Latin digits are Inter's in every language; a picked font without them jitters, which is its user's choice.

**Monospace (`code`) only for text the user copies or compares character by character**: links, ids, file paths and format codes in a task's details, and commands.
Sizes and speeds stay in the interface font, which is narrower and quieter in a dense row.
It is the system's own monospace, with each OS's named one before the generic (`index.css`): Chromium doesn't know `ui-monospace`, and its generic monospace on macOS is Courier, a serif.

**A path shown on one line never loses its end**: when it doesn't fit, its start gives way and the whole path is its hint (`PathEnd`); a path that can wrap wraps.
Why: a path's end names what it is, the folder or the file, while its start is the part most paths share, so a path cut at its end ("/Users/someone/co…") hides the one part that tells it apart.
The home folder reads as `~` wherever the window shows a path (`Namer.homeShort`); a hint and a copy give the path whole.
Where only the file or last folder matters, as in a coded line, the folders give way first and its last name stays (`PathText`).
A field the user types a path in shows its end as it opens.

**A small fixed scale**: 11, 12, 14, 16 and 18 px, each step about 1.1 to 1.2 times the last, never fluid.
Those are its sizes at the shipped text size, 14 px; the user moves it from 11 to 24, and every step keeps its share of it (`--text-scale` in `index.css`), but nothing goes under 10 px.
So a size is always a step of the scale (`text-2xs` to `text-lg`), never a number of pixels, and what holds words has a least height, never a height they must fit in: buttons, rows and the sidebar grow once their words need the room, and stay as they are until then.
A column or field as wide as its words takes its width times `--words` (`index.css`), and a bar that folds when it is narrow counts its width in its words (a container query in `em`), so larger words fold it sooner.
Text size is apart from the zoom because they answer two wishes: words that are easier to read, and a window that is larger as a whole.

- 14 px is the default for rows, controls and body text (`body-md`, `label-md` for controls);
- 12 px for a row's second line, hints and data (`body-sm`, `data`);
- 11 px only for counts in badges, and counts and lengths on thumbnails (`label-sm`); nothing is smaller at the shipped size;
- 16 and 18 px for headings (`title-md` for a section or screen, `title-lg` for a task's or profile's name at the top of its view).

Weights: 400 for text, 500 for controls and labels, 600 for headings.
No all-caps or small-caps labels, no letter-spacing tricks: a group's label is plain case, set apart by its size and weight.

## Layout

**A 4 px grid.**
Spaces are 4, 8, 12, 16 or 24 px: 8 inside a row, 12 to 16 between groups, 16 at a screen's edges.
A task row's 6 px padding is the one exception, so a 36 px thumbnail fits 48 px.

**Controls** are 32 px tall (28 px small, 24 px extra small inside a dense row, or for a support action under a screen's own, such as a failed start's Copy details); a target smaller than 24 px is spaced so a 24 px circle centred on it touches no other target (WCAG 2.5.8).

**Each fact once per screen**, where it is acted on, plus the sidebar's badge that carries it to other screens.
A finished download's row says its own day only where no heading does, in an order that doesn't run by day (Largest first, Name); in a phone's room the row says the day without its time, so its size stays, which is what Largest first is read for.
It names its site only while the finished ones shown come from more than one: when every one shares a site, its name on each row is the same word over and over, and the site's chip says it once.
A heading never repeats the item already highlighted in the sidebar or the list beside it; such a screen keeps its title as a heading only screen readers announce.

**The field a bar exists for gets the width.**
In a toolbar, the address or the search field grows; the rest shrinks to icons with hints or moves into a menu.
The address takes all the room there is, and gives way down to 96 px, 64 while the zoom is open, before anything wraps: a second line that comes and goes with a count or a longer word moves the page under it.
Where the rest still doesn't fit beside it, the rest wraps to a second line, in the order it is read, so Tab follows the eye.

**A list of cards keeps to one column, however wide the window.**
In Downloads the rows, the line of filters over them and the add panel share one centred column of at most 960 px, with the same edges wherever a scrollbar fits beside it.
Beside an open pane the column takes the room that is left, up to the same width.
Why: across a big screen a title stood at one end of its row and its buttons at the other, under an add panel half as wide, and nothing told the eye they belonged together.
Ruled out: the details always open beside the list, nearly empty for a download that is just running, and a card's facts spread across the window, which still left a title far from its status; the table, whose headings say what each column is, takes the width instead.
Transcripts alone sets cards side by side, since each is prose to read.

**Downloads is one list, what needs the person and what runs on top.**
Needs you, Downloading, In line and Paused come first, then what finished or was cancelled, by the day it ended, newest first; there is no screen for finished downloads.
Chips narrow it, one at a time: All, Needs you, In progress, Finished, Cancelled, each with how many rows it shows, as every heading and the line at the foot count them: a playlist is one, whatever it holds, and says itself how many of its videos are done.
A playlist is in one place: In progress until all of it is done, then Finished, which shows only what is finished. A row that folds several downloads of one trouble says how many, and counts as those.
Ruled out: a playlist still going under Finished too, which put a Downloading heading there; and counting a playlist's videos, which put 62 over ten rows and grew while a playlist was still being read.
Sites, kinds and the time are in one menu beside Find; each one picked is a chip of its own under the line, which its ✕ takes off.
Such a chip wears primary blue as the picked state chip does, its tint, words and ring, since both narrow the list: in grey it was too easy to miss that the list is filtered.
The time narrows only what ended: what runs or needs the person has no end yet, so it stays.
Why: a finished download that moved to another screen left the person looking for it, and one list by state and day says both what goes on and what was done.

**The window opens on the first downloads while the rest load.**
They come in the order the list shows, so nearly every later row goes below those already there, and one that doesn't moves nothing under the pointer; what finished waits under the last of them; the line at the foot says how far it is, "Still loading: 1,840 of 2,500 unfinished", as the finished ones, which it doesn't count, are in the total that takes its place.
Until the last is in, no chip, heading or folded row says a number, since one that grows reads as the truth, and Retry all comes with its count.
Select all takes each row as it comes, but for those the person takes out, a playlist whole, and its buttons come with the last row, so no press reaches fewer than all; another filter meanwhile clears it.
Find and the filters search every download from the start.
A table sorted by anything but the day would put later rows between those there, so it shows once all are in, and the foot's count stands in its place.
Why: with 5,000 downloads the window said Starting Arroxy… for seconds, though the first screenful is ready in a moment.
Ruled out: empty rows for those to come, since a playlist of 300 is one row and nobody knows how many rows there will be until they are read.

**Cards or a table, as the person picks on each device.**
Cards come first for everyone; where there is room for every column, one line offers the table until it is tried or closed.
The table is the same rows, picks, keys and menus, one line each across the screen's width: a name, then the columns the person keeps, whose order and widths are theirs; a row's main action sits in its status, its buttons beside ⋯ show under the pointer or with the keyboard's focus, and the rest is under ⋯.
A running row's status says the percent (how much so far, of a size nobody says), the speed and the time left, each whole or not at all: where the room is short the time left goes first, then the speed, and one that has a column of its own isn't said twice. The numbers keep the room they usually need, so little beside them moves as they change.
Under 45 rem, an open pane counted and larger text needing more, cards show and the pick is kept; a phone has cards alone.
On glass too the table takes the whole width, past the column that cards keep to.
A heading sorts only by what the core can order, and looks like one that sorts only then; speed and time left never do, as rows would move under the pointer. A sort orders each section by itself: what needs the person and what runs stay on top whatever is sorted by.
By Status, rows that stand alike stand together, those that lack something or whose file is gone first among what finished, then those on a drive that isn't connected: one drive left at home would otherwise bury the few files that are gone.
Progress has a column of its own only once picked, since the status says the percent. Its order is taken as the heading is pressed and stays until the next press, and a download that begins meanwhile goes last: ordered by the second, rows would change places under the pointer.
Each column's edge is at its start, since the name takes what the others leave: the edge then follows the pointer.
The Library has the same table in place of cards, with columns of its own beside its pictures; both go by the one order picked over them, which a table's heading picks too.
Why: cards read best for a few downloads, and with thousands a person compares sizes, channels and dates.

**The Library's filters stand in a column beside what they narrow,** in sight until the person hides it with the button at the head of the entries, which stays as they left it.
First one tree of kinds, an icon on every line: Everything, then each kind with things in it, and under Everything, Videos and Music their parts, such as single videos, playlists and channels, whose numbers add up to their kind's. One line is picked at a time.
Under it, the person's own folders with Sync and the way to add one, whether there is a transcript, the site, and when it was downloaded: one of each at most, and they narrow what the tree has picked. What was taken out is the last line.
Each line says how many things it would leave; a line that would leave none goes, unless it is the one picked, and so does a group with nothing to choose between.
Over the entries stand the names of what is picked, how many that leaves, and Clear.
Nothing else closes it: details that open beside take room from the entries, never the column.
Hidden, its button says how many groups are on; on a phone, with less than 30.5 rem for both, it opens the same lines over the entries.
Why: a menu behind one icon hid them, and one that tells single things from lists was missing.
Ruled out: a column that folds by itself as details open; chips over the entries with a menu beside them; kinds and single things or lists as two groups, which overlap.

**Playing takes one press in the Library, and looking takes one too.** A play button stands in the corner of a picture under the pointer, before each line of a list, and in the ⋯ menu: it plays the thing with its details beside it, or goes on with a course or an album at the part the person stopped in, on the list's own page, with all it holds on one side and the part that plays on the other.
A list's picture has a second button beside Play that opens that page and plays nothing.
A press anywhere else opens the details alone.
A double-click plays a single thing as the button does, or in the person's own player where Settings says so, and opens a list's page.
At the top, while nothing narrows the Library, a row Go on holds what was left midway and the next part of each list, the latest first; each card goes off it by its ✕ until it is played again.
A list's details and its page have one main button, Go on with lesson 3, or Play where nothing of it was played. A line of it shows how much is left, or a tick once all of it was played.
The tick is a button, for who saw it elsewhere or wants it back; several picked things and the ⋯ menu have it too. A mark says how far the person is, so Go on passes over what is marked and never goes back to it.
Ruled out: the play button in the middle of a picture, which took the press that opens the details; a list whose plain press opens its page in place of its details, which hid all they offer.

**What plays goes on while the person looks elsewhere,** on any page: a video floats over it, or its sound goes on in a bar at the foot, as they last chose.
✕ stops it, and its picture leads back to its details.
While it does, another thing's details show that one's picture with Play on it, which puts it in the other's place.
The next part of a list starts by itself: a song at once, a video after five seconds in which Cancel stops it.
While it plays from a list, Previous and Next stand beside Pause in every player, and on Cmd/Ctrl+← and Cmd/Ctrl+→ from anywhere but a field.
They go by the list's order, over what can't be played but never over what was: what starts by itself and Go on pass over that.
Neither marks the part left as played, which Next once did: a count of watched lessons would then grow with every look ahead.
At the list's ends the button rests in its place and keeps the focus, so Pause never moves under the pointer.
The speed picked while a list plays is kept for that list on this device, and so is skipping silence, as an album's rests are music; a thing played by itself starts at 1×.
What is played from its details on a list's page plays in that list, as from its line.
Opening a text ends what plays, as a text has its own video beside it.
Where there is a transcript, its lines are subtitles on the picture, here and in the details, off until the person turns them on and then kept so on this device.

**The player is the same everywhere:** in a thing's details, on a list's page, floating, in the bar and beside an open text, with the same controls in the same order.
What is used all the time stands on the picture: the place in the file, the 10-second jumps, the volume, the speed, subtitles and full screen; how subtitles look and skipping silence wait in one small panel.
In little room the less used ones give way into that panel, by measured width and in one order for every place (`useFits`), so none is cut off or lost; the place in the file, Play, the panel and full screen always stay.
Full screen lasts from one part of a list to the next. A note being written is kept until it is saved or left: its video waits and goes along, floating, when the person looks elsewhere, such as at the lesson's PDF, and nothing starts after it by itself.
A new control takes its rank there, never a breakpoint of its own.
The panel opens beside the picture, not over it, and a sample line stands on the picture while nothing is said, so each change of the subtitles is seen as it is made; there is no Save.
Its keys work wherever the focus is, except where the focused thing uses the key itself: a button's Space, a list's arrows and letters, a menu, a field.
So a press on Play gives the player in the details the focus, as the row it was pressed on would take every letter; what starts by itself leaves the focus where the person is.
Beside an open text the arrows go by lines, and elsewhere by 5 seconds, with the lines on , R and . there.
Where the video stands is picked from the same drawings in both places, and kept for each apart: the details, over the whole page, floating, or its sound alone.
In the Library it leaves the details only once it plays, so looking through a list never covers the list, and its place there offers it back.
Silence is heard from the sound itself as it plays: gaps between a transcript's lines hold music and work shown without words.

**A course is studied on its list's page,** as an album or a channel is gone through: the parts on one side, the one that plays large on the other.
Once something of it was played, the page's first line says how many were watched, or played for songs and podcasts, and how long the rest goes on, over a thin bar; what didn't arrive, the whole length and the size go to the line under it.
The bar goes by the parts played to their end, never by minutes, so it agrees with the number beside it, here, on the list's picture and on its card under Go on.
Each list it holds is a section: a heading with its own count and bar, which folds on a press anywhere on it, and a tick that marks all of it.
Only the heading folds and unfolds: a part that starts in a folded one lights the heading and opens nothing, and what is folded is kept for each list on this device.
Find and Missing open every section, as a match in a folded one would be missed.
Numbers count on through the sections, each of which starts at 1 by itself; so on a page in sections Go on names no number.
The arrow keys stop on a heading, where Enter or Space folds it and ← → reach its tick; a range and Select all go past headings and take what a folded one holds.
A place played to moves no record, so whatever shows a tick, a count or a bar reads it through `view/played.ts`: one that reads the record alone stays as it was after a press.
Ruled out: a player's screen for courses beside this page, which would show the same lessons twice.

**A thing in the Library opens with its player,** in the side pane, on from where the person stopped, and doesn't start until asked to. It is the same player as an open text's; one that can't show the file says so and offers the person's own.
This pane has no footer: Open in your player and the folder stand in its header, the rest under ⋯, and the body goes from what the thing is for to what it is tied to.
Under the picture stand two short rows of buttons, what it can be read and what it can be made into, then lines that lead on: the download, everything else by the same maker in the Library, its page, getting it again; the lists it is part of; what it was made from and what was made from it. A press on another of its files plays that one there.
What a later release brings stands in its row, locked; what fits only videos isn't shown for a song or a document.
A small mark on a picture says that there is a transcript, in a list of anything it holds.
A list's details, such as a course's, go the same way: what it can be read, where it comes from, the first five of what it holds with the way to all, then its transcripts. A list has no player, so its picture stands there, with its main button under it.
Several picked at once are translated too, which asks into which language first. A button says how many its press takes, and no number where things and lists are picked together, as one may be in the other.
Why: the Library is where a person picks what to work on, and a page of facts with Open at its foot led nowhere.

**A PDF beside a lesson is read in the place of its details,** filling the pane, and Back or Escape returns to them, so the list stays and a lesson that plays goes on in its floating picture.
Its tools stand in one row over the pages. Pages stay white in the dark theme, as paper does and as their pictures need; what is round them follows the theme.
Where it can't be shown, words in the pages' place say why, with what to do next, and the system's own app is always among it.

**In line shows the same downloads by the site they wait at.**
It is Downloads' third view, beside cards and the table, on a phone too. Cards stay what everyone starts with, and a tip tells of it once downloads wait, marking its button on the switch.
Each site is one box: whether it lets Arroxy in, who goes next and what holds that one, and under it, once unfolded, those after it and the site's limits. The download slots all sites share stand beside the sites, or over them as a strip where there is little room.
A place in line shows only where the core says it; without it the oldest come first and nothing is called next.
A site that asked Arroxy to slow down has an amber edge and words, and one that blocked it red ones: the first lets it in again by itself, the second refused outright. A site that is open has no colour. Whose time a closed site keeps, the site's or Arroxy's guess, is said in words.
Why a site or a download waits is never cut: where it doesn't fit beside the name it goes under it, and wraps there, so only a row with longer words grows.
What needs the person isn't here: a button says how many and leads to Needs you.
A row opens the download's details on their own In line tab, which shows how far it has come and what holds it.
Under the site's limits there stands what the site answered lately, the newest first: when, what it said, what Arroxy asked for and as whom, for which download, and when the next try was due. Only a refusal by the site has a colour, its door's. A page shows at a time, as a site may have a thousand.
The step a download stands at, and the limit that holds it, wear the accent: they mark the place, not that it runs.
Only a file's bar and a time left draw again as files move, since thousands may wait.
Why: the cards say what each download waits for, never who goes before it, nor that one closed site holds two hundred.

**Rows in view keep their place** when a download joins, ends or goes above them.
At the very top nothing is held, so a new download shows at once; nor while the person scrolls, nor as another sort or filter starts from the top.
Why: among thousands a person loses the row they were reading, and the pointer comes to rest on another download.

**Work that is no download is one line on top.**
While transcripts are got for finished downloads, one line over the list says how many and what they wait for, with Stop; it opens to which they are, and goes by itself once none does.
Where several were asked for together it counts how many are done, and once they have ended stays only when some lack a part of what was asked for: it says how many, opens to which and why, and has Try again and Dismiss.
One alone shows only after three seconds, as most take less and a line that flashes by pushes the list down and up.
Why: they hold a slot and use up a site's limit, so with nothing shown a waiting download has no visible reason to wait.
Ruled out: a row each, which two hundred at once would bury the downloads under and each of which would then have to be cleared away.

**What videos say has a page of its own, Transcripts.**
One box searches what every video says, its name and its description; on each card found stand the first places that say it, each with its time.
With nothing typed it says what to start with, Choose from the Library first, then Open files, and under them Read last: the few texts opened last, each with where its video was stopped.
It has no list of its own: the Library is the one list of what a person has, so All in the Library and that first card open it with With a transcript picked.
Why: two lists of the same videos with filters of their own answered the same question in two ways, and a person couldn't tell which one to open.
It has no switch of its own: a transcript comes with the subtitles a download takes, or is made there.
What a search finds and Read last are cards side by side, up to three, the one place in Arroxy that does so, each with the first three lines of what the video says.
Why: here a person looks for a video by its words, and prose reads in a narrow column; a card a window wide would be one long line of it.

**An open text has the whole screen, its video beside it.**
Reading, watching and asking are one job, so nothing of it is in the side pane: the words stand at one side, and the video at the other over what is made of them.
The video is beside, large, floating or a sound bar at the foot, as the person last left it on this device; in a narrow window it stands over the words. It never starts by itself, and goes on where it was left, which a line says with the way back to the start.
A row is a sentence with its time, not the paragraph the core reads by: a sentence is what a person hears again, copies or has explained. A site's automatic captions have no full stops, so they stay paragraphs.
A press on a word opens what can be done with it, and with its whole line. The line keys (← R →) work wherever the focus is in the text, so a hand on the keyboard learns without the mouse; the text is one Tab stop, its lines a step of ↑ and ↓ each.
Until Arroxy makes texts, a transcript opens in the side pane, as other details do.
The search box says what the page is for, as its name alone doesn't.
In an open transcript a translation stands under each line, smaller and quieter than the words said.
One bar over the text, which stays as it scrolls, says the language, who translates (always, since an AI is sent the words) and how far it is, with Stop.
A line without a translation says so in its place, with Try again: a gap would read as silence.
No button there sends the text to another translator than the bar names: the bar first says who it would be and where the words go, with a yes of its own, and a translator picked there is kept only with that yes.

Why: what someone remembers of a video is often a sentence, not its title, and Downloads' Find, which looks for a download, has no room to show where it was said.

**Making transcripts is one line, on Transcripts:** how many are done, the one being made and how far it is, and one Stop, whichever screen or client asked for them.
It counts one kind at a time, the kind being made: a translation that is done is no transcript.
Where its Stop ends more than one, the button says how many.
On a playlist's page, and in its details in Downloads, the line is that playlist's alone: it counts, names, tries again and stops its own videos, and says that they wait their turn while another's is being made.
Under it, each on a line of its own and only while it is so, stand what Arroxy asks (which language is spoken), what waits for Resume, and those that ended without one, with Try again and Dismiss.
Meanwhile the sidebar shows a spinner beside Transcripts, or, while Arroxy asks, the question's icon in the warning's colour.
A video's own state is where its transcript would stand: in its details, on its open page and on its card.
The first press on a computer, and one for many hours, asks first and says what it takes.
Why: the work goes on for hours beside downloads, and a row of each in Downloads would bury them.
A Stop on a course's page that ended everything would throw away hours of hearing that nobody there can see.

**A transcript made from the sound in the wrong language is made again beside where its language stands:** "Not French?" opens the languages, and the text stays until the new one is there.
Why: a person who picked the wrong one sees it only once they read the text, long after the question is gone.

**A finished download that has a transcript leads to it from its row,** by a button beside Show in folder; where the row is narrow, ⋯ holds it.

**A playlist's texts are a page of their own in Transcripts,** reached from its details in Downloads and the Library: its downloaded videos in its own order, one button that makes the transcripts that are missing, one that translates those that are there, and one search through all of them.
A video opened from it lies over it, leads back to it, and has the one before and the one after beside its name.
Why: a course is read in its order, and its lessons lie far apart among all videos.

**Saving to notes asks once where to,** shows what the note will hold, and from then on a press saves; the button says so for a moment, and nothing in the text marks what was saved.
Why: the note is the person's list of what they kept, and a second one here would drift from it.

**A filter never hides trouble.**
While a filter hides a download or a notice that needs the person, one line says how many, with Show all, which takes every filter off.
The app opens on All, and adding a download in this window shows everything again, so the new row is in sight; a filter otherwise lasts until it is taken off, also when the person goes to another screen and back.
Where the line has no room for the chips' names, each but the picked one shows its state's icon in their place, the same its rows have, with its count; the name is its tooltip.
Why: a list narrowed yesterday, with a question waiting out of sight, reads as nothing to do.

**Move to trash is apart from Remove from list.**
Remove takes the row and keeps the files; Move to trash takes the files and keeps the row, which then says they were removed. So only Move to trash shows a bin: Remove from list and Clear finished show a list with a cross. It is last wherever it stands: a finished row's ⋯ menu, the selection's More, the details' menu.
A question always comes first and says of how many downloads, with no "Don't ask again", since it is about files. A file no trash takes, such as one on a USB stick in Windows, stays until a second question, which names it, has a yes.
Why: both words sound like deleting, and the one that touches files must never be pressed for the other.

**Coming is quiet, and never disabled.**
Below the screens the sidebar has one entry, Coming soon, smaller and dimmer than the screens, with the features' count at its end; it opens a menu of the features Arroxy plans, and collapsed to icons it is one icon that opens the same menu.
It leaves out a feature that stands locked in a place of its own, below: shown twice, the list grew past what anyone reads.
Bare stage labels (Soon, Planned, Later) divide the menu's entries, which are ordinary items: a disabled item can't take focus and reads as broken.
While a feature's page shows, the Coming soon entry is the usual blue on the usual grey row, and in the menu the feature is blue alone, its icon included, without the grey row, which in a menu is keyboard focus.
Why one entry: eleven entries under six working screens made the sidebar read as a list of what Arroxy can't do yet.
An entry opens a page: the mascot, a muted line for the stage, a heading that says what the feature will do (never its name, which the sidebar already shows), muted text, one outline button, "I want this", and links to the stage's other entries.
A thumbs-up beside each entry of the menu votes for it: a voted entry keeps a small filled thumb.
A first vote asks, on the entry's page, and says what a vote carries; it sends only on the user's yes, and "Don't ask again" in it makes later votes one click.
A vote sent says "Noted" for a few seconds in a chip in the entry's row of the menu, which stays open for it, never a toast and with no count; a vote that fails does say so in a toast. A vote is sent once: while it is on its way its thumb is disabled wherever the entry shows. The page says where asking is turned back on: Settings, This computer, "Before sending a vote".
Where the core can send no feedback there are no thumbs and no button.
A language Arroxy has no words for gets the same vote as a small outline button, "Ask for {language}", at the end of the line that says so (Settings, Appearance; the import's preview).
First start offers it once, as a line of its own, "Want Arroxy in {language}?", with Dismiss, while its Language row says the rest.
Either way: the same first question and "Don't ask again", "Noted" for a few seconds in its place, then "Asked", with no count.
Why: products that promise nothing look dead, and the entry is shown to excite users, so it stays below what works and never competes with it.

A coming feature may also stand where it will be, once what is around it is there (`ComingHere`): its control as it will look, dimmed, with Coming soon's rocket on its corner. Pressed, it shows the entry's words and "I want this".
A control that is only a part of an entry says what it will do itself.
Studio is such a line under Transcripts, which leads to its page, and leaves the menu.
Why: someone who looks for it there learns that it is coming, and a plain disabled control would read as broken.

**What Arroxy can do is where a person looks for what they don't know to ask for.**
Its entry, a light bulb, stands at the sidebar's foot over the line that sets off Settings and what comes and goes beside it (a figure, an offer, an update), so its place never moves.
It has no count and no dot: it is there when wanted and never asks for attention.
The page lists the features in groups named by what the person wants, not by where they are in the app; beside the list the picked one has its loop, one or two sentences and one button, which goes to the place where it is used, its field focused or its row marked.
Where the page has no room for both (under 45 rem), a feature unfolds under its own row.
Smaller features stand under And more as buttons alone: a loop for each would bury the ones that need showing.

**The browser extension has an entry among the screens until it is used.**
It is the last of them, over Coming soon, with a puzzle piece, and opens Settings on the page Browser extension, where Settings' own entry is the one marked.
It shows only in the app's own window and only while a browser here could be given the extension and would find Arroxy, and goes once the extension has added a download: from then on Settings' list and What Arroxy can do lead there.
Where Arroxy is a Flatpak the person must first share a folder, which gives away part of its sandbox, so nothing points at it there until they have.
Why there: the foot never scrolls, so another line in it takes one from the screens in a low window; at the end of the screens it is itself the first to scroll out of sight.
Why it goes: it is a thing to do once, and the sidebar is for where a person works every day.
Its tip hangs on it, as Explore's and Agents' do on theirs.

**The community's links are one quiet line under Feedback**: Discord and Telegram side by side, each its mark and its name, small and muted as Coming soon is, in the sidebar's foot.
They are links, so one click opens the page in the person's own browser; collapsed to icons they are two icons, named in their hints.
A name is never cut: where a wider font leaves the line too narrow for both, Telegram goes under Discord.
Where the core takes no feedback the line stays, since it needs no core.
About has both links too, and so has the Mac's Help menu.
Why: people who want to ask or to hear news look beside Feedback; two full entries would read as two more of Arroxy's screens and, in a low window, push two of the real ones out of sight.

**The sidebar is the person's to arrange, in Settings.**
Settings' page Sidebar lists its pages, each with a handle that drags, moves by ↑ and ↓, or, pressed, opens a menu that does, and a switch; the entries below them can be hidden and keep their places.
A right click on an entry hides it, or moves a page by one, and leads to that page in Settings; nothing in the sidebar itself drags, where a press that slips would move an entry.
Downloads always shows, since it counts what waits for the person, and so does Settings, the way back.
A hidden entry is out of sight, with no More in its place, and shows where it stood only while its page is open or asks something: with the sidebar open the lit entry is a page's only title.
One a later version brings shows after the one it usually follows, whatever the person moved.
What comes and goes by itself (the figure, an offer, an update) is no entry and can't be hidden; Studio's line goes with Transcripts and with Coming soon.

**A tip of one control in sight hangs on that control; any other is a box over the downloads.**
Where what a tip tells of starts at one button of the window, the tip is a bubble whose arrow points at that button, ringed in the accent: a box elsewhere would have to describe where to look.
The sidebar's buttons count, since they are in sight beside Downloads, so Explore's and Agents' tips hang there, as another view's hangs on the switch.
So does a button that is grey until a link is in, such as Choose first: the bubble shows where it is and stays through presses in the add panel while the button waits for that link.
A bubble's words say "here" where the arrow already says which button.
A bubble takes no focus as it comes, and any other press beside it, or Escape, puts it away for the day, since it covers what is under it.
A tip with no one control on this screen, such as downloading any file, or whose control is out of sight as it comes, as in a low window, is a box between the filters and the first row, which stays until it is answered.
A finished row's own menu is no such control: every row has one, it moves as downloads finish, and often none is in sight.
It stands where a person looks as they open Downloads; at the list's foot it was missed.
Both have the mascot, one or two sentences and Got it, and come only as Downloads opens or a window out of sight comes back, never while the list is in use, so no row moves under the pointer.
Show me opens the feature on the page What Arroxy can do, its loop playing; a tip of another view has a button that turns that view on, since doing it says more than a loop.
New marks one an update brought.
Settings, Tips turns them off, beside the way to the page.

**Sleep when done sits under More, with a moon on the line while it is on, and its last minute is a bar on every screen.**
Under More it is an item with a check, and where the core doesn't offer it, dimmed with why under its name.
The moon's hint says what it still waits for, and pressing it turns Sleep when done off.
The bar counts the last minute down where the update's bar stands, in its place, with Cancel, on every client; the app says it in a notification too while none of its windows has the keyboard. On a Mac it opens its window too, since macOS shows no notification until the person has allowed Arroxy's, and doesn't say so; so it does where the system can show none.
Cancel takes the keyboard as the window comes to the front, so Enter keeps the computer awake, but not from a field, a dialog or an open menu; in a window in use it takes it only where nothing has it.
For its first second, and while letters are typed, it leaves Enter and Space alone, since the window may come over an app someone is typing in.
Once the bar is gone the keyboard goes back to where it was.
Why: it is set now and then, not all day, so it takes no room while off; but a computer that sleeps under someone is worse than one that stays awake, so its last minute is where nobody at Arroxy can miss it.

**An update shows twice: a bar to act on, an item that stays.**
A newer Arroxy shows as a bar under the top row on every screen, over the whole main area, a side pane included, never over the sidebar, and on Downloads under the add panel, over the list alone: what it is, its one next step (Download the update, Stop downloading the update, Restart to update) and ×.
× closes it for that version on every client, whatever the update does next; the sidebar's item goes on saying it.
An item in the sidebar's foot, above Settings, stays while there is an update and says where it stands ("Update to 1.2.0", "Updating · 54%", "1.2.0 is ready", in red "Update failed"); it opens Settings, Updates and tools, where the update can always be taken.
An install that updates by hand, such as by a package manager's command, has How to update in the bar, which opens Settings too, where the steps are.
Windows' portable version never updates itself, so nothing there may read as if it did: the bar says so and offers Switch to the installed version…, whose dialog says what changes and what stays before anything downloads, and Download the new file; Settings says it even while nothing new is out, and the sidebar's item says "1.3.0 is available", then "Downloading · 54%".
Downloads doesn't say it again.
Under the pointer or with the keyboard's focus, the item and the bar's button show what the update brings in a card beside them, never over them, scrolled within a height, with Full changelog, a link to the release's page, always in sight at its foot; a press shuts it.
The card opens at once, with no delay and whether or not its words have arrived, at one height, so nothing moves when they do: until then it says it is reading them, and where they can't be read it says so, with Try again.
The card holds nothing of its own: Settings, Updates and tools has the same as a row, for a finger, the keyboard and a screen reader.
While the update downloads or has failed, they show no card, since then the item says where it stands.
A window that stays at Starting Arroxy… shows no bar, so after 5 seconds that screen offers the update itself, closed bar or not, and the tray has Download the update and then Restart to update: the newer version may be what mends the start.
Why: as a grey line on Downloads nobody on another screen saw it, and once dismissed nothing outside Settings said there was an update.

**The sidebar's figure says what it counts.**
While downloads are under way, the sidebar's foot shows how far they are, as words above a bar, and the words start with what is happening: "Downloading · 1 kB of 1.1 MB", or "Paused · …" while the downloads are paused.
How long is left is a line of its own under them, in a row's words ("about 10 min left"), once every size is known.
Why: a bare "1 kB of 1.1 MB" with a bar read as disk space.

**Responsive by structure, not by shrinking type.**
The sidebar collapses to icons from a visible button (and Cmd+B, named in its hint), remembers that, and still shows where the user is and the Needs you count, as a dot or a small badge.
The smallest window to design for is 800×600.

**A look or a decision opens in the side pane**, beside what it is about, never in a sheet or a dialog: a task's details, its question (which videos, the quality), why it failed, a playlist's chooser, editing a profile or your defaults.
Editing a profile or your defaults takes the side pane from whatever it shows, Done gives that back, and for a profile Open in Profiles is on Done's arrow.
Why: a user who wants to change one choice while adding a download shouldn't travel to Profiles or Settings and back, and the pane opens beside the screen without covering it.
**First start is the one step-through flow: it covers the whole window once per device, and for a user from old Arroxy the import's question is its first step.**
Its steps come from the core's `welcome` notice, each with the mascot, a heading, a body in a centred column that scrolls, and a footer pinned to the bottom with the step's count, Skip the rest, Back and Next, one primary button.
Every choice writes as it changes and every row starts at the value it has; nothing waits for an answer but the last step, and the import's step alone has neither Skip the rest nor Back.
**What Arroxy is for** is the last step before Done: three points, each an icon, a short line and a sentence, then Full Terms, which opens the README's, and where to read it again.
Its one button is I understand; it has Back but no Skip the rest, which leads here from every step before.
A person whose first start is over, as after an update, gets it as a page of its own over the window, "Before you go on", in the same frame with neither count nor Back, once.
It has no tick, no close button and no colour of a warning: it says what Arroxy is for in the voice of the other steps, and opens on its title, so Enter presses nothing unread.
Settings › About shows the points again.
Its welcome step offers the themes as Appearance's discs, only of the side the window shows, and a pick takes both sides, so the whole window wears each pick at once; under them Glass, which says why where the window has to stay flat. A theme of its own for each side is Settings' to offer.
Why: a new user's first download goes as they want with no trip to Settings, and a question asked in the side pane beside an empty queue was missed.

Every pane is built the same, so it is learned once:

- a header that names what it is about: its title, one line of context, and close at its end, at the height of the screen's own bar, so the two borders meet in one line;
- one body that scrolls;
- a footer pinned to the bottom, but for the Library's details: the main action at its end, the pane's other actions on that button's arrow, and at its start only what the pane says nowhere else.
  For a question that is what its Download makes ("1080p VP9, 1 sound track (Opus) · 57 kB"), with a problem or a verdict on a line under it.
  For a list it is what each of its videos comes to ("Each video: up to 1080p, MP4"), on one line that gives way to the buttons.
  With neither, it is when the question was asked.

**The import's question and its result say what matters and keep the rest one click away.**
The question is one list: a box, an icon, a name and at most one short line for each thing that can come over, with what a group's settings and each profile become behind the row's arrow, closed at first, and everything that stays behind in one place under the list.
The result is a line of short sentences in place of the notice's words, what came and then only what the person may have to act on or miss (a site that needs a new sign-in, a file that is gone, a failure, that some things stayed behind), and its buttons; the account whole is behind Details.
Why: written out, both were a wall of text, and the one line that needed the person was lost in it.

A question opens with one line saying what to do ("Pick a quality, then Download."), never how many choices it holds: every choice is filled with its suggestion, so the count asks for work the user doesn't have to do.

A hold only the user can lift, such as a download waiting for a sign-in, shows in the pane's body as a bordered block on the pane's own ground: its status line with the raised hand, what to do and what follows where the catalog has words for it, its progress where it has some, and the hold's fixes as outlined buttons under it.
Why: a fix in the footer sits where a task's Download does and in its colour, so a person looking for it found nothing to do; the footer then carries the task's own actions, all outlined while the card is up.

**One width for every pane**: 576 px where there is room, never under 320 px, while the main area keeps 400 px beside it, decided by the room the area has, not the window's width.
The queue gives up its usual room so the pane's content, a playlist's list above all, gets it.
Its border drags, moves with the arrow keys when focused, and resets on a double-click; the width is remembered.
Beside a list's own page in the Library the pane holds the main thing, a large video: there it takes all but 440 px, where that is more than 320, and has a remembered width of its own.
What the pane holds fits its width: a grid shrinks its cells before it scrolls.

**A question's sections stand side by side where they fit.**
Under the switch between Video and Audio only come the picture's formats, the sound's, those that hold both, the subtitles and the part to download, in that order until the person sets another.
Each goes under the one before it while that column is no taller than the picture's, else into a new column while there is room, else below them all; a wide pane has three columns, one of 576 px two, a phone one (`view/columns.ts`).
Where a section stands follows from what the site offers and the pane's width, never from what is picked, so no press moves what it pressed.
A format is a small card, its size over its file type. A size the site only estimates looks like any other, since a "~" on most cards was noise: the whole download's size beside Download says "about".
What holds for every card of a section, such as that all are streamed, its heading says once; so a language under the heading Automatic wears no mark of its own.
Why: in a wide window everything stood in one column at its start, and with an ordinary video's 27 formats the sound was out of sight.

**The blocks of a question are the person's to arrange, in the panel and in Settings.**
A block is a kind of format, the pinned choices, or a section of the others: all stand in one order, formats among choices where the person wants them, and every choices editor follows it; the switch between Video and Audio only stays over them all, the search and the layers' line over the first of the choices.
Arrange blocks, in the pane's header, is in the accent and stays while the panel scrolls: as a quiet icon beside Why this pick? nobody saw it.
It folds the panel into one line a block, each standing where the block will stand, since whole blocks are taller than the screen they would be dragged over. Settings' page Choose first panel is the same view, so nobody has to look up a link to change it.
Nothing moves while a line is held: a bar shows where it lands, so lines of different heights never swap back and forth under the pointer. Its handle moves it by the arrow keys too, and, pressed or tapped, opens a menu that does.
Each move is kept at once, and one press brings back the usual order, the pinned choices' own included. A block a later version brings stands after the one it usually follows, whatever the person moved.
The order is this device's, as a wide window and a small one want different ones; the pinned choices and theirs are the same everywhere.
Ruled out: a handle beside every heading, always in sight, where a far move passes the screen's edge.

**In less room a pane is a page with Back**, over the main area, as a split view collapses into a navigation stack on a phone: Back sits before the title where close was, and Back or Escape leads one level up and returns focus to the row the page opened from.
The main area waits beneath it as it was, its scroll, filters and selection, and a pane moving between beside and page keeps what it holds and where focus was in it.
A list beside what it shows (Profiles, Settings' sections) does the same: where the list and a 320 px page don't both fit, the list shows alone and a row opens its page with Back.
Why: a sheet over a dimmed list hid the list anyway, and one level at a time works as the phone web app will.

**One bar.**
The window has no title bar: Arroxy's top row is it, with the window's own buttons where the system puts them: at its start on macOS, at its end on Windows, at either or both on Linux.
Why: a title bar over a row that names the same screen spent two rows on one, and Windows draws it in its own colour, white over a dark window.

- The system draws the buttons, on the row's own ground, so their shapes, their order, their names in a screen reader and Windows' snap layouts stay what the user knows; Arroxy never draws its own.
- The top row is 48 px at 100%, and at any zoom the buttons are as tall as it is, or on macOS, which keeps their size, in its middle. Whatever row is at the window's top, a screen's bar, a pane's header, a page's, leaves them their room, and what is in it gives way as in a narrower window.
- Its empty parts and its title move the window and a double-click there maximises it, or on macOS does what the system's settings say; its controls stay controls.
- Where the buttons are at a side pane's end, the pane's close is at its start: beside the window's own × one would be pressed for the other.
- With the buttons at the sidebar's side, the mascot and Arroxy's name follow them, and the name gives way first where they and the sidebar's button don't fit.
  The icon rail is narrower than the buttons, so with it the mascot goes and the top row runs over the rail to the window's edge, one bar under all the buttons.
  Where that row wraps, as Explore's in a narrow window, its second line stays beside the rail, so the rail's icons don't move from under the pointer that just pressed one.
- In full screen on macOS the buttons go, and the row takes their room back.
- Downloads has no such row: its add panel starts at the window's top, and the window moves by what is empty around it.
  It keeps the list's column, but ends before the window's buttons, so where they reach into the column it is shorter than the list.
  Where they would leave it so little that its tiles stack, as in a narrow window on Windows, it stands under an empty row, with the screen's title while the sidebar is folded.
  Why: that row held the sidebar's button alone, and cost the list a download.
  Ruled out: the panel as one line until a link is pasted, since the list then moves down under the pointer and Download is out of sight before there is a link; the link box alone in the row, cut off from its Download.
- The sidebar's button is in the sidebar's head while that is open, and at the start of the screen's top while it is folded, so it is in one place on every screen.
- What has no row of its own at the top, such as the startup screen, keeps an empty one. In first start's the mascot stands, in the middle, so the window's buttons never meet him at either end.

**A toast shows at the bottom of the main area's start**, beside the sidebar, over the list, and it rises above a footer at the main area's foot, such as a page's or the Profiles list's.
Why: a pane's footer and a settings row put their action at the end, so a toast in the window's end corner covered Apply, Retry, More and Install until it went.
A path in it longer than about two lines gives up the folders between its drive and the last ones, since it lies over the list's last rows and takes their clicks; the download's details show the path whole, and so does the toast's hint.

**Settings take T3 Code's settings layout**, a layout people already know:
the pages, each with its icon, under a few headings down a column with Settings' search at its top and its key shown;
over the page, a header saying where it is (`Settings / Appearance`, the page's name alone in a narrow header) with Restore this device's settings at its end;
the page a centred column of titled groups, each a rounded card of rows divided by lines, a row its name, what it does under it and its control at the end.
A row the user set, where Arroxy ships a value, has a reset mark beside its name.
The header repeats the picked page on purpose: it is where the person is, and in less room the only one shown.

**The Telegram bot's page stands in the sidebar too**, under the screens, lit there in place of Settings while it shows.
A dot at the entry's end says that the bot doesn't work, amber where that needs the person, and its hint says it in words.
Why: a bot used from a phone is forgotten in Settings, and a link sent to one that stopped is lost after a day.

**Settings has many short pages, each for one question a person comes with**, such as where files go, why it is slow or which subtitles, and none is much longer than a screen and a half, but the two that are lists, Logs and Site limits.
Site limits has a row for each site with limits of its own, then All other sites, and under it, folded, the sites that go by its numbers: a person may have asked hundreds.
The first press that would have an account ask for more than Arroxy would asks first, under its row, since the site may lock it; for a site, which only refuses sooner, the warning comes with the change.
The user's defaults have a heading of their own over their pages, each of which says first what defaults are; the folder and names stand on Downloads all the same, where people look for them.
The first of them is Pinned: the pinned choices of every choices editor, the one set they all share, with the same pin and the same way back to the starting ones.
A pinned choice stands on its own page too, its pin lit, since Pinned is another page here and not the top of the same one: without it Video and sound would lack the quality people come there for.
The sections of these pages fold as every choices editor's do, but one never touched is open: a short page of closed headings would show no choice at all.
So Settings remembers them apart: a section opened for a look in a profile and closed again stays open here.
One named as its page, as Subtitles is, has no heading of its own and doesn't fold.
Downloads names the pages of what 1.2.0 had there.
Why: one page of every default was six screens long, so a setting was hard to find beside pages of one row.

**Browser extension is a row for each browser here, never a picture of what it will do.**
Each has its name and one outline button that opens its store's page in that very browser; where the app can't pick the browser, the row says before the press that the page opens in the default one and has the link to copy; elsewhere the link comes with the press.
One that can't have the extension stands last, its name muted, with why under it in place of the button, so a person who looks for theirs never wonders whether Arroxy missed it.
What keeps every browser out, such as the switch that is off, stands first on the page, said once, with the button that mends it where one can, and no browser has a button until then.
The switch stands on this page, not on This computer: it means nothing without the extension.
A phone's page says only that the extension goes into a browser on Arroxy's own computer.

**A profile stands right beside the list it was picked from**, one column of at most 768 px at every width, the room past it left empty.
Why: centred, it drifted away from its list as the window grew.
Ruled out: its choices in two columns, or in as many as fit, which put every choice in sight at once where one calm column was wanted.

**A resize line shows where to grab it.**
A line that drags, such as the side pane's border, is a 1 px border at rest and a 3 px primary-blue bar under the pointer, while dragged and on keyboard focus, where the bar is its focus ring.
The sidebar's edge, which shows or hides the sidebar on a click, shows the same bar under the pointer.

**Right to left.**
Arroxy runs in right-to-left languages, so layout uses start and end, never left and right (`ms-`, `ps-`, `start-`, `text-start`, not `ml-`, `pl-`, `left-`, `text-left`).

## Elevation & Depth

Flat.
Areas inside the page are separated by a 1 px border or by the second grey, never by a shadow.
A shadow means "this floats above the page and will close": popovers, menus, dialogs, toasts and tooltips only.
No cards inside cards, no card per row (a list stays a list), no coloured glow (but Glass, above), and no coloured side stripe thicker than 1 px.

## Shapes

**A control's shape says what it is.**
Buttons, tabs and badges are fully rounded; fields (a text field, a select, a text area) have 8 px corners; a choice of one of several is one joined track of outlined toggles, 8 px at its ends; an unchecked box is hollow (Colors, Fields).
Why: when fields, selects and toggles took the buttons' pill too (the `base-rhea` style the renderer was set up with), a column of selects read as a column of buttons, nothing led, and every screen looked generated; the three shapes are the ones desktop apps use, so each is known before it is read.

- Panels, the add box, popovers and dialogs: 10 px corners.
  Rows and thumbnails: 6 to 8 px.
  Progress bars: 4 px tall, fully rounded.
- Icons come from one set, Lucide's outlines: 16 px in rows and buttons, 12 px in extra-small buttons.
- Each section of the choices has its icon, the same wherever it shows: a choice group's heading in a profile, a list or a download's own choices, and the same section's heading in a download's question (part to download, subtitles, picture, sound, picture and sound together).
- Every item of a ⋯ menu starts with its verb's icon, the one that verb has wherever it shows, an action's button and a row's own button included (`components/action-icon.tsx`, by the action's code): a column of marks lets the eye find a verb without reading the list, and one icon per verb is learned once.
- A row's ⋯ menu begins with what it acts on, small and on one line: the download's or the list's name, or how many downloads.
  Why: the menu covers part of its row, and in the table the name is at the other end of a wide line, while Remove and Move to trash are in it.
- Making a value your default, or several, is a bookmark, wherever it stands: a pin keeps something within reach, a choice in every editor or a profile on the add bar, and never changes what a download makes.
- The one exception is a service's or app's own mark, where a row or a button is about that service or app (About's GitHub, Discord and Telegram, the sidebar's Discord and Telegram, the browser tab of first start's demonstration, drawn as a browser draws one, and Agents' Add to an app buttons and its list of coding agents):
  Lucide has no glyph for a brand, so it is the single-colour mark, 16 px, in the text's colour: muted in a row, the label's on a button.
  A browser's alone is in its own colours (`components/browser-logo.tsx`; the extension's page, first start's last step), since a person knows theirs by them.

## Components

**Every control has all its states**: default, hover, keyboard focus, pressed, disabled, loading and error.
One shipped with half of them is unfinished.

**A control's look says its weight.**
One primary (filled) button per area.
Secondary actions share one style, the outlined button.
No bare-text button: an action that stands on its own, at a row's end or under a section, is an outlined button, and a link-styled one sits only inside a line of text, where it reads as part of the sentence.
A row as wide as its list, a disclosure (a control that shows or hides what follows it), a choice in a list, menu or tabs, a place in a nav or a breadcrumb and a name that opens or edits what it names (a channel's name, a profile's name over its choices, the profile a picker shows) are not actions of this kind and keep their own look.
The screen tests, run by hand with `ARROXY_BARE_TEXT=1`, fail on any other bare-text button in the states they check (`packages/renderer/test/screens/bareText.ts`).
Every choice of one of several (a list's filters, first start's light or dark, a list's one profile or several) is one joined track of outlined toggles, the `ToggleGroup` with `variant="outline"`, so it reads as one choice rather than as actions; the selected one is tinted blue with a blue ring.
What is picked by its looks, light or dark and a theme, is picked from small drawings in its own colours instead: the picked one has a blue ring and a mark beside it (a check, a sun, a moon), so colour isn't its only sign.
Rare actions (duplicate, reorder; a choice row's Undo this change, Make … your default, Follow your defaults) go into one "…" menu, as on a queue row.
Hiding a built-in profile is in that menu too, and one click away on its row in Profiles' list: an eye that always shows, open on a shown profile and crossed on a hidden one, in a column of its own.
Why: a list of 19 is tidied many at a time, and a menu for each is three clicks.
A status never looks like a button, and an editable field never looks disabled.

**A file has a quiet tile in the picture's place**, on the add bar's card and in every row: the muted fill with the icon of its sort (a document, a disk image, an app, an archive, or any file), never the tint a video wears while its picture loads.
Why: a file has no picture to wait for, and the icon says what it is before its name is read.

**The add bar's tiles are the one place a button grows.**
Under the paste box, the buttons that start a download (Download; or This video and The playlist; or One video and A playlist) are 48 px tiles with an 8 px radius, sharing the bar's width.
Choose first…, Several links and Just this once are 32 px outlined tiles with a chevron, sharing the row beneath them whatever the box holds, so no link moves them; for a finger they are 36 px.
The first says what it opens once the link is known, Choose formats… for a video and Choose videos… for a list, in the same place and as wide.
In a narrow bar the three give up their chevrons together, and in a narrower one their icons, so their words stay whole.
A tile holds its icon, its title and, when it has a menu, its ▾.
Words typed in place of a link turn the box's link icon into a magnifier and the Download tile into Search, which names the site and the words; its ▾ picks another site, which is searched at once.
Search and Enter open what was found with the top result ticked, so nothing is downloaded that nobody saw.
A line at the bar's foot, under every button of it, says what pressing Download does only where the tiles don't, never only in a hint:
which part of a list it takes, that it makes another copy of what you have, or left out what is already in Downloads, that the link lacks what the profile makes, that a link may be a list, or where a link's own file lands and that the picked profile isn't used for it.
For one plain video, or a list taken whole, there is none.
Every other button keeps the 32 px and the full rounding of Layout and Shapes.
Why: adding a link is the app's one everyday job and the bar its front door, so its first press gets the biggest target, in the shape old Arroxy's users know; two tiles of one size side by side read as two ways to take the link, a video or its list, not an action and an extra; and a tile keeps its place and size while late facts change only its label (No button waits).
The profile is picked for most links and decides what Download makes, so its row is the one other thing as tall.
While the box is empty, Download is grey (`foreground` at 7%, `muted-foreground` words) and not a faded blue, and turns blue as a link comes: the bar's one colour is on the next step.
Ruled out: the profile and Just this once in one box beside Download, 24 px each, where the button used daily was no bigger than the one used now and then, and most of the box took no press.

**The profile has a row of its own**, under the download tiles at every width and as tall, inside a field's border, so it reads as what the download is made with, never as one more way to download.
It holds this device's own profile first, then up to three quick profiles the person pins, and the arrow that opens the picker with every other; the one in force is lit.
A press picks for the links at hand, as the picker does; the lit one pressed again goes back to what they had, and the next links start at the own profile again.
A profile in force that has no place, such as a site's or one picked in the picker, takes the last place while it is, so no place moves.
The pin stands beside each profile in the picker and in Profiles' list, lit where it is on and otherwise shown as the row is pointed at, or always to a finger; the own profile, which is always there, needs none, and neither has Per link's picker, which lists sites.
With no quick profile the row is one tile, "Profile" in small words over the name, which opens the picker from anywhere on it.
Where the bar is narrow the places give up their icons, and in a narrower one their words are smaller; a long name takes two lines.
Why: most people move between two or three profiles, and the picker makes each change three presses.
Ruled out: the quick profiles beside Download, whose row holds one, two or no tiles as the link asks, so they would move or shrink with each link; a download button for each, which makes the bar's one blue action several; and the last ones used in place of pinned ones, whose places change under the hand.

**The add bar's box is where a new person starts, so it reads as a box at first sight.**
It has a field's frame, 44 px tall with an 8 px radius, `background` inside it and the focus ring round the whole of it, and its hint is in `foreground`.
While it is empty its icon is blue and Paste at its end is the bar's filled button, 32 px; while a paste waits, ✕, which clears it, has Paste's place.
It is as tall with a link in it as without, so Download doesn't move from under the pointer as a link comes.
Why: with no frame, grey words and Paste as bare text it read as a heading over the blue Download, which couldn't be pressed yet, while Find and the profile under it had frames; people looked for the place to paste with it in front of them.
Ruled out: the whole box in blue, loud every day and as if already focused; and a box that is large until the first download, which no one who updates would see.

**The profile comes first, and Just this once stands by it**, under it on the add bar, beside it on Watch and, as its icon alone, on Explore's toolbar.
The profile's picker lists the profiles and nothing else, by group, in three columns, or two where it is narrow, each read down, so all of them show at once.
Just this once opens the pinned choices, the very rows the choices editor leads with, for these downloads alone, and after them any other choice these downloads change: a changed one is blue with its way back, and Reset all, Save and All choices… stay in sight under them.
What it changes shows without opening it, each value saying which choice it is, so nothing changed is hidden, and the button turns blue.
On Watch the values stand beside it as links, each with its way back.
On the add bar they take the place of the button's words, as many as fit whole and "+N" for the rest, with every one in its hint: a line of links made the bar grow with each change, which moved the open panel and left a hole under Download.
With one choice changed it opens on that choice's values, so changing it again takes no more presses than a link did.
Until the person changes a pin, a line in it says how a choice comes to be there.
Why: a profile is for every day and a one-time change for now and then, so each has a place of its own; and which few choices matter differs from person to person, which their pins already say.
Ruled out: both in the profile's picker, where the changes took more room than the profiles; and an icon alone on the add bar, which looks like Choose first…'s and says nothing until pointed at.

**The add bar takes no more height than it needs**, since the downloads under it are what people came to watch: 8 px between its rows and around it, and a row's empty end is used before a new row is added.
Its box holds one link, or the words of one search, a long one wrapped to three lines at most.
Copied links waiting for the person are one 44 px row under the box, the same for two or twenty: how many, their sites, Open and ✕; Open is the filled button while the box is empty and no paste waits, the box's Download staying in its place, disabled, and Paste outlined.
What a pasted link's look-up found is a 52 px card, its picture beside two lines; where the bar is under 672 px it is 68 px, with a line more for its note.
A link the person already has gets the same card before any look-up, with the title and picture of what they have, which stay until the look-up's own come.

**No button waits.**
A download button works as soon as a link is in the box.
Late facts fill a place kept for them and never move, remove or disable a control.
A fact that changes what a button starts changes its label first.
What has no place kept, such as a link copied elsewhere, waits while a button of the add bar is pressed, so the button is still there as it is let go.

**Compact state markers are an icon with a hint**, not a text pill: the hint opens on hover and on keyboard focus, and the icon's accessible name carries the meaning.
On a phone, where nothing hovers, a marker that matters shows its words.
Inside a control the user picks, such as a format's card in the quality grid, a marker is short words instead, since no hint can open inside a control the keyboard is on.
Where words don't fit, the marker stays: in a list row, such as a profile's, the row's own hint names it; in a grid, such as the quality grid's dot, Why this pick? over the grid says what it marks.

**Labels say what happens.**
Delete on what the user made, Hide on what Arroxy ships.
A deleted profile is kept rather than erased, marked Deleted, so the downloads and subscriptions that use it keep working and it can be restored; the label still says Delete, because that is what the user means.

**Everything works from the keyboard alone**, as fast as with the mouse for the everyday jobs: add a link, answer a question, pick entries and formats, select several downloads and act on them, pause and resume, find a file, change a profile or a setting.
Escape always steps back one level: it closes the open menu, then clears a selection, then closes a pane or goes Back from a page.
Nothing is reachable only by hover or drag: a row's actions take focus, a border that drags also moves with the arrow keys.

**Lists** (the queue, a list question's entries, and every later list of rows) follow one set of rules, as Finder, Mail and Explorer do:

- _Selecting._
  A click selects the row and shows its details where the screen has them.
  Cmd+click (Ctrl elsewhere) adds or removes one row.
  Shift+click selects from the anchor, the last row clicked without Shift, to this row, replacing the range it made before.
  Each works anywhere on the row, and a row never selects its text.
  Cmd/Ctrl+A selects every row shown; Escape clears the selection.
  In a checklist, where the selection is the answer (a list question's entries), a click, Space or Enter adds or removes the row, as its checkbox does, so one stray click never drops the rest; it is a listbox while its rows hold no buttons, and a grid once they do, as the playlist chooser's profile menus and List buttons.
- _What stays selected._
  A selection follows the item, not its place, through live updates, moves between sections, filters and find.
  A range never takes a row that isn't shown; a selection a filter hides says so ("3 selected, 1 hidden").
  A row that stands for several items, such as a list's downloads, selects them all; picked, it stays picked whole as items join it, until one of them is unpicked.
  A closed row, however it closed, holds no pick inside it unless the row itself is picked, or the item alone is, with its details open: a person sees all that an action will take.
- _A playlist, channel or other list in Downloads_ is one row, its downloads behind its chevron: those that run, then the rest still to come in the list's order, a paused one in its place, then what finished.
  Its line says how far it is and what it does now ("14 of 60 videos · Downloading"), with a bar under it, and after them how many of its downloads need the user ("2 need you", in the warning colour); those stand for themselves in Needs you, naming the list.
  It says Downloading while any of it goes on, a moment's wait between its site's requests included, so the line stays still; when nothing moves, it says why in a download's own status words.
  Its button pauses or resumes the whole list, and ⋯ cancels it.
  Why: one link reads as one thing with one place to stop it, and a line that changed with every step said nothing of how far it was.
  What its filters left out is one quiet line under that, in its details too, which counts up as files are checked ("12 left out: 8 too short, 4 too old"); the table's cell says how many, and the rest in its hint.
  A press on it shows which files, a level under the list's details, a chip for each reason, and each can be downloaded anyway.
  Why: a file that goes missing without a word reads as a fault, and a notice at the end comes too late to change the filter.
- _A running download_ says its sizes, how long is left and its speed ("2.9 MB of 7.8 MB · about 10 min left · 1.2 MB/s"), each whole or not at all.
  In little room the speed goes first, then the sizes, which the bar under the line shows too; the time left stays.
- _Keys._
  The list is one Tab stop.
  The arrow keys, Home, End, Page Up and Page Down move focus;
  Shift with them extends the selection;
  Space adds or removes the focused row, and Shift+Space every row from the last one turned to it;
  a list of titles, such as the chooser's, moves to the first row whose title starts with what is typed;
  Enter opens it, as a click does (a list's row opens its list's details;
  its entries show from its chevron, reached with the right arrow).
  A finished download's file opens on a double-click and Cmd/Ctrl+O, and shows in its folder on Cmd/Ctrl+double-click and Cmd/Ctrl+Enter, as in Finder, Spotlight and Everything (in the Library they play it in Arroxy, unless Settings names the person's own player); a file's row in its details takes the same double-clicks, and a phone's double-tap does nothing more than its taps.
  Both clicks count for the row the first was on, even if the details that open have moved something else under the pointer.
  A right click on a row, or the keyboard's menu key, opens the row's ⋯ menu at the pointer; on a row of a selection it opens what the bulk bar can do (a trouble's row picked alone keeps its own), and any other row it picks alone first, opening no details and no bulk bar, so what is picked is always what the menu acts on.
  Delete (⌫ on a Mac) runs the Remove of what is picked, as its menu or the bulk bar does, but asks first even for one download, until the user turns that question off, since a key takes one stray press and nothing brings the row back: Enter goes ahead, and Escape keeps the pick. It does nothing on a row that only has the focus, in a text field, or while a menu or dialog is open.
  In a row, the right arrow moves into its buttons and the left arrow back.
  Focus shows, and stays on its row when the list changes; when that row goes, it moves to the one that takes its place.
- _Screen readers._
  A list whose rows hold buttons is a grid of rows with `aria-multiselectable` and each row's `aria-selected`; one without is a listbox.
  The number selected is announced, and the bulk bar is a labelled toolbar.
- _Checkboxes and the bulk bar._
  Checkboxes show on hover, while the keyboard's focus is in the row, and on every row while a selection is on.
  On a touch screen none show until a long-press on a row picks it and starts a selection; while it is on, a tap adds or removes a row, and every row shows its box until the last is deselected or ✕ ends it, as a phone's own lists do: a box on every picture all the time read as clutter.
  A row's checkbox sits over the start of its picture, and a trouble's row, which has none, keeps that place free before its state's icon: a column of its own stayed empty wherever the checkbox hid, and on a phone it pushed every row's title a checkbox's width in.
  While several are selected, except while a list's row is picked alone, which shows its list's details, the bulk bar takes the filters' place on their one line, and the rows hide their own buttons: ✕ (Deselect, with Escape in its hint) and the count, the two actions that apply to the most rows, the rest under More, and those that delete last, after a gap.
  An action that asks for a value first, as Limit speed… does in the side pane and Change folder… in the system's folder picker, is always under More.
  In less room Copy links goes under More first, then the two one by one, and then those that delete, last in it after a separator, so no action is ever cut off.
  An action that applies to fewer rows than are selected says how many ("Pause 8"), and its hint names them.
- _Long lists_ select their rows not drawn yet, in ranges and select-all alike.
- _A list beside what it shows_ (Profiles, Settings' sections) picks one row at a time, and the pick follows focus: the arrow keys show each row's page as they move, and there are no ranges or Cmd/Ctrl picks.
  It is still one Tab stop: Settings' sections a listbox, Profiles' rows, which hold buttons, a grid.

**Keyboard shortcuts are named in tooltips**, not as key chips inside buttons, and no shortcut is the only way to do something: every hidden capability has a visible way in.

**Every shortcut is a row of the one command table** (`src/commands/table.ts`): its keys, its label and where it works, the whole window or while focus is inside one area.
Hints and the app's menu are drawn from it, one listener runs it, and a test over the whole table refuses two commands on one key, a command on a text field's editing keys (Cmd/Ctrl with A, C, V, X, Z or Y) where text is typed, and the global hotkey Arroxy ships.
Keys are matched behind one module over TanStack Hotkeys' pure functions, so letters work on every layout (Ukrainian included) and typing in a text field never fires a key without Cmd, Ctrl or Alt.
Keys a widget handles inside itself, such as a grid's arrows, stay the widget's.

**A screen with more rows than fit has a search.**
Settings' search looks inside every page: it finds a row by its name, what it says, a value it offers or another word for it ("vpn" finds Connect), in the user's language; a new row brings its words.
One letter alone is looked for in names, there and in every choices editor, and past them only where no name has it: it starts half of all values and other words. A digit, or a Chinese, Japanese or Korean character, is looked for everywhere.
A page that is named by what is typed comes first, then the others by their best row, and Enter goes to the best one.
A search over rows forgives a typing slip, but shows a guess only where nothing fits as typed, and says so ("Closest to …"); a word with a digit is never guessed, since H.264 is not H.265.

**Menus, popovers and tooltips render outside their container** (a portal), so a scrolling list never clips them.

**Explore's toolbar never freezes the page for a hint.**
The page is a native view, drawn over everything of the window's, so whatever opens over it first turns it into a still picture.
A menu may; a hint may not, since the pointer passes over the toolbar all the time while a video plays.
The card on the update's buttons (An update shows twice) may too, since it opens only once the pointer rests on one, and those lie outside the toolbar.
In the toolbar the pointer gets the computer's own hint (`title`), and the keyboard gets the usual one beside its button, over the toolbar, on one line that is cut where the toolbar ends.

For the same reason the page's zoom opens in the toolbar and not in a popup, which would cover the very page it changes.
It takes its room from the address and, on a narrow toolbar, from Download's word, whose button shows its icon alone meanwhile, so the page stays where it was; it stays open until it is closed.

**The shield says what happens to ads, not what was asked for**: on, off, getting its lists, or unable to block, in amber; the line under the toolbar says why, unless the page itself has a problem to tell.
Before, it said it blocked ads while it had no lists and blocked none.

**The links' own menu is told of once**, on the second Download pressed over a site's page: only then has someone done the long way what the menu does without opening each page.

**The Downloads panel stands beside Explore's page**, under the toolbar, so the address keeps its width and the button that shows and hides it stays where it was pressed.
It holds the filters and the list alone, since the address bar is Explore's way to add, and what a row opens shows in it, with Back, so the site stays in sight.
It is hidden until the first download is added there, which brings it out, and from then on it stays as the person left it; hidden, its button counts the downloads that run and those that need them.
While its list is in sight no toast says "Added": the new row does.
Its hints and menus stay inside it, and the target of its line lies on its side, since the page takes the pointer over itself.
In less room it narrows, then the sidebar folds to its icons, then the list covers the page, which goes on playing unseen; the one asked for last shows.
Over the site, which the person can ask for in Settings, the site keeps its width and its layout, and what doesn't fit isn't seen: its end under a panel on the right, and past the window's edge with the panel on the left, where the site starts beside it.
Then a strip of the site is enough to stay in sight. Arroxy's own view of a site is never cut: the panel stands beside it.
Beside is Arroxy's own choice, since nothing of the site is out of reach then.
Why: adding from a site meant going to another screen to see what became of it.

**A tooltip is dark in both themes**: the foreground colour as its fill in the light theme, the popover colour with a thin border in the dark one, and the arrow matches.

**The mascot** stands beside words that say the same, never in their place, so he has no name for a screen reader.
He is the brand's character in a mood: a pose fits the words it stands beside, whether that is a greeting or a site that let nobody in.

- A new pose is drawn by the same hand: held beside the others at the size the app shows it, with their outline, bevel, shine and blue, their eyes and their mittens.
- His eyes read only with his face: he looks at the user or shuts them, or turns to a thing beside him, his face and body with him.
  Pupils this large, moved alone, look like eyes that disagree.
  Turned, both pupils go to the same place in their whites, so each eye points at the thing with the other covered: one left near its middle looks at the user.
- He greets as first start opens, on a screen that is still empty and beside what is coming, his open hand on an arm that comes out of his lower side, where his mittens sit, never from the point at his shoulder.
  "Hi!" stands beside him in the window's language, as text.
- In a download's wait for its site he fills the details' card: asleep until a newer downloader comes, at the site's closed door, or ticking a box that won't stay ticked where the site asks whether Arroxy is a bot.
  The door bears the site's mark where Arroxy has it, else the first letter of its name, never an icon asked of the site, which has just turned Arroxy away.
  Around him a ring fills until the next try, blue since that try is Arroxy's own next move, with the time left on it, so the card needs no line for it; with no next try the ring is empty and says nothing.
  Under it come the wait's title, one sentence, Try now and Sign in: a wait that asks for nothing takes few words.

**A download that can't start says why and what to do on its row.**
While a wait keeps its link from being looked up, or waits for the person, the row has two buttons at its end: the wait's own fix, filled (Sign in, Try now), and See why, outlined, which opens the details.
The core names the fix, so a row, the details, the add bar's card and the command line lead with the same one; a wait with none has See why alone.
Where a site asked Arroxy to slow down or refused this network, a try too soon makes the wait longer, so no button is filled: See why comes first and Try now stands beside it, outlined.
Choose shows only once there is something to choose.
These rows are the one place a list has filled buttons: the fix is what the person came for, and rows that wait for the same thing fold into one, whose buttons stay outlined and whose downloads show See why alone, as do a list's entries that Arroxy goes on with by itself.
A fix that would delete what is downloaded is never on the row nor in its menu, only in the details, outlined, beside a sentence that says it.
In a narrow window and in the table only the first of the two shows, so the status keeps its room: a click on the row opens the details, and a long fix is cut before the status is.
The add bar's card and a paste's links have room for one button too: the fix, or See why.
Where the fix is a proxy found, or the way back from one that is down, it leads and Try now is in the row's menu and the details' footer; a proxy found is named only by the wait's help, so the card and a paste's links show See why in its place.
The details show the wait and its fix in a card and never a spinner beside it, which would say that Arroxy is still looking the link up.
Why: a pasted age-restricted video's row said Choose, which named neither what was wrong nor the way out, so people added it again and again without signing in.

**A dialog is the last resort**: only for something that must stop everything else or destroys data.
Everything else keeps the rule: inline, a popover or a panel comes first.

**A question may stop asking, unless something would be lost or leave the computer.**
A question met again and again has "Don't ask again", kept only when the person goes ahead, never on Cancel.
Settings, This computer, lists each such question by what it asks about, with a switch, and one button turns them all back on.
One about deleting files, or about sending something private, never has it: with the question before a Remove turned off, it still comes when a failed download is among those removed, whose unfinished files would go.
Clear finished… always asks too, since it takes the whole finished part.
Why: a question answered the same way every time teaches people to press yes unread, and then the one that matters is pressed unread too.

**A wait shows by how long it lasts**, so a quick look-up never flashes a spinner and a slow one never sits silent:

- under 0.1 s, nothing;
- up to 1 s, a small cue on what started it (a button's pressed look, a field's busy mark);
- up to 10 s, a spinner, or, for a list still loading, placeholder rows where its rows will be, never a spinner in the middle of the content;
- up to a minute, a progress bar with what is left;
- longer, the work goes on in the background (a download's queue row) and a notice says when it is done.
  A wait whose length isn't known starts at nothing and moves up the ladder as time passes.

**An empty screen says what to do next**, such as how to add the first link.
Downloads with nothing in it also says that a link may lead to nearly any file: seven sorts as buttons, each telling in a sentence how to copy such a link, since most people take Arroxy for a downloader of videos alone.

**Focus** is a 1 px border in the ring colour plus a soft 3 px halo, except on a resize line, whose focus is its 3 px bar (Layout), and on a list's row, whose focus is an outline inside its edge (2 px in the queue), so a marked row's ring and a neighbour or the list's clip never cut it.
Under Windows' contrast themes, which drop shadows, a solid outline in the system's highlight colour shows instead (`index.css`).
Those themes drop grounds as well, so there an open page's entry is filled with that colour, and what is picked is outlined in the words' colour.
What is itself a colour, such as an accent to pick, keeps its own.

**Scrollbars and other native parts stay native**, in the theme's `color-scheme`: their shape and size are the system's.
Only a scrollbar's colours are ours, and not on macOS, whose scrollbars float over the page: a `field` thumb, which is 3:1 on every theme's page, on no track of its own.
Linux drew the track as a grey strip beside a dark page, and it would stand out more beside a coloured one.
On glass, a scrollbar that lies on the light or the sky itself has a panel's ground for its track: over Aurora's dark water the thumb was as dark as the sea. One inside a pane has that pane's ground already.

## Motion

Motion says what is happening: that something changed (a popover opening, a row arriving, a bar filling), or that something goes on by itself where the screen would otherwise stand still.
What says neither stays still: a control, a list or a pane doesn't move as it loads and doesn't bounce.
So four things play by themselves, each because a still picture says it worse:

- First start's demonstration of the everyday job shows how a link becomes a download, in a 10 s loop of opacity, transform, size, colour and filter.
- What Arroxy can do shows how each feature is used in a loop of 8 to 15 s: the pointer, the menus, the side panes and the downloads of a window drawn by the app's own parts, its menus and panes too, so a loop changes as they do (`src/screens/canDo/scenes.tsx`).
  Explore's toolbar and the frame round a pane are copies, as the app's own need a live page or the core, and a test compares the toolbar with the app's.
  Only the picked feature's loop runs.
- The mascot in a download's wait for its site (Components, The mascot) shows that Arroxy hasn't given up, over a wait that can last for hours: he naps, waits at the door or ticks a box, and acts out each new try.
- The mascot waves once, for 2.5 s, where Arroxy meets the person: as first start opens, on its welcome or on the question of what comes over from an earlier Arroxy, and on the empty Downloads the first time it shows after Arroxy opens.
  Everywhere else he stands still, since people read, choose or work beside him.

All four play only while they can be seen, and under the system's reduced motion stand still in a pose that says the same.
What can stay open for hours also rests: the mascot in a wait plays for about half a minute, then once every half minute, since motion costs processor time for as long as it lasts.

- State changes take 150 to 200 ms, easing out.
  Screen code lists the properties it animates (`transition-colors`, `transition-opacity`), never `transition-all`, which also animates the first paint and a theme switch; `src/components/ui` keeps shadcn's own.
- A pulse or spinner appears only on something that is running right now.
- With the system's reduce-motion setting on, nothing animates (`index.css` turns animations and transitions off); progress still shows through the bar's length and its words.

## Where this differs from Impeccable

The rules for tool surfaces above adapt Impeccable's Operate guidance (see Attribution).
Nothing from Impeccable is part of Arroxy (no code, binary or CI job): its checker's rules become Arroxy's own checks instead: source lint, locale-string lint and DOM checks, so no unreviewed binary of its runs on Arroxy's code.
Where its other guidance conflicts with how Arroxy is used (simple by default, complete one click away, a dense queue), Arroxy decides:

- **"Grey with one accent is the category default; give the shell a coloured rail or a tinted ground."**
  No: the shell stays neutral and colour goes to state and data.
  Impeccable's own Operate rules make restraint the floor.
- **Fewer features, accordions, step-through flows, one primary action per screen, more white space** (its distill and quieter guidance).
  No, where they would hide everyday controls or thin the queue: Arroxy keeps everything one click away, and density is the target.
  One primary action per _area_ stays.
  The one step-through flow is first start, which covers the window once per device and hides nothing afterwards: every choice in it is in Settings.
- **Theme the browser's own surfaces, scrollbars included.**
  Only the scrollbar's colours, and not on macOS (Components); the rest follows the theme through `color-scheme`.
  Selection colour and the caret may follow the palette.
- **A system font is a sign of an unfinished design.**
  No: Inter is bundled for the scripts it covers; Chinese, Japanese, Korean and Arabic use the system's fonts on purpose (every target OS has them, and a bundled one would cost tens of MB).
- **Blur, backdrop filters and clip-path in motion.**
  No: a control's, a list's or a pane's motion here only shows state, within 200 ms.
- **Light or dark chosen by the scene.**
  No: the system setting decides.

## Do's and Don'ts

- Do give each download state its colour and its icon together, everywhere it shows.
- Do keep chrome grey and spend colour only on actions, selection, state and data.
- Do use tabular figures for every number that changes.
- Do put the everyday controls on the screen and the rest one click away.
- Do name a shortcut in its control's hint.
- Do show a wait by how long it has lasted: nothing, a cue, a spinner, a bar, then the background.
- Do show each fact once per screen.
- Do use start and end, never left and right.
- Don't use amber or green for a button, red for any button but one that deletes or ends something, or primary blue for any state but running; a ring that fills until Arroxy's next try shows that try coming, not a state.
- Don't colour a finished, paused or waiting task's row, icon or status.
- Don't draw text under 11 px.
- Don't put a cheerful pose beside bad news: the mascot's mood is that of the words beside it. A failure has no mood drawn for it, so it has no mascot.
- Don't put a card inside a card, or a shadow on something that doesn't float.
- Don't restyle native pickers, or a scrollbar beyond its colours.
- Don't make a control, a list or a pane move as it loads or bounce, or use `transition-all` in screen code; what may play by itself is in Motion.
- Don't open a dialog where a popover or inline control will do.
- Don't add a token without its reason here.

## Reviewing a screen

What a review of a screen covers here, beyond the rules above.
Use it cold (`CONTRIBUTING.md`) comes first; the base to compare with is the screen on `next`.

- **Sizes:** 640×600 (the narrowest the shell allows), the default 1100×760 and a large one; the phone web app at a phone's width; light and dark.
- **States:** reach each with a dev scenario, in the app with `pnpm dev app --scenario <name>` or the dev app's Scenarios menu, or for a browser or the CLI with `pnpm dev start --scenario <name>`; the list is in `packages/dev/src/scenarios.ts`.
  A state no scenario reaches gets a new scenario in the change.
  A full queue is a thousand rows.
- **Components:** shadcn on Base UI, from `src/components/ui`.
  Add a missing one with `pnpm exec shadcn add <name>` in `packages/renderer`, never `shadcn@latest`, which skips the lockfile and the install delay.
  Its controls draw the focus ring as a `box-shadow`.
  Base UI's Tooltip opens only on `:focus-visible`, and its content is found by `[data-slot=tooltip-content]`, not the `tooltip` role.
- **What the maintainer's critiques most often catch:** each fact once per screen, a control's look saying its weight, compact state markers as icons with hints, and a visible way into every hidden capability.

## Attribution

The tool-surface rules in this file (one family on a small fixed scale;
accent only for actions, selection and state;
every control in all its states;
overlays that escape their container;
quick motion that only shows state;
a dialog last) are adapted from the Operate and craft-floor references in [Impeccable](https://github.com/pbakaus/impeccable) by Paul Bakaus, at commit `c1e0e54`, licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
Changes: rewritten for Arroxy, with the rules listed under "Where this differs from Impeccable" reversed or dropped.
The format follows Google's [DESIGN.md](https://github.com/google-labs-code/design.md) specification.
