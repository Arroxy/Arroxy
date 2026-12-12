import { expect, it } from "vitest";
import { isNameOnly } from "./names.ts";

const keep = ["Arroxy", "Firefox", "H.264", "AV1", "MP4", "WebM", "GitHub", "SponsorBlock"];

it("takes a string made only of names, placeholders, digits and marks every language writes alike as not translatable", () => {
  for (const text of [
    "Arroxy",
    "Arroxy {version}",
    "H.264",
    "AV1 · H.264",
    "MP4 / WebM",
    "<b>GitHub</b> {count, number}",
    "{kind, select, a {Firefox} other {SponsorBlock}}",
    "{count}",
    "·",
  ])
    expect(isNameOnly(text, keep), text).toBe(true);
});

it("takes a string with a word of its own, a name inside a longer word, or punctuation a language writes its own way as translatable", () => {
  for (const text of [
    "Open in Firefox",
    "Arroxy is ready",
    "{n, plural, one {# Firefox window} other {# Firefox windows}}",
    "Firefoxes",
    "12 MB",
    "{source}: {value}",
    "{what} ({about})",
    "{day}, {time}",
    "{label}…",
    "{action}?",
    "{label}.",
    "{value}%",
    "{",
  ])
    expect(isNameOnly(text, keep), text).toBe(false);
});
