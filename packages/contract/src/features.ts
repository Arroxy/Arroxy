import { enumOf } from "./codec.ts";

const features = {
  file: "Nearly any file",
  playlist: "A whole playlist or channel",
  several_links: "Many links at once",
  explore: "Browse inside Arroxy",
  extension: "From your own browser",
  shortcut: "From any app, with keys",
  agent: "Ask your AI agent",
  sound: "Only the sound",
  part: "Only a part of a video",
  start_time: "Start at night",
  sleep: "Sleep when done",
  transcript: "Read a video's words",
  change: "Cut or convert a file",
  own_folder: "Videos you already have",
  course: "Take a course",
  note: "Notes while you watch",
  said: "Find where it was said",
} as const;
/**
 * What Arroxy can do, as the page "What Arroxy can do" lists it and a tip
 * tells of it, in the page's order.  The core and every client name a
 * feature by these ids alone, so no tip can lead to a feature the page
 * lacks.
 */
export const Feature = enumOf("Feature", features);

/** What a tip tells of: a feature, or another view of Downloads, which is on no page. */
export const TipId = enumOf("TipId", {
  ...features,
  line: "Your downloads by site, in line",
  table: "Your downloads as a table",
});
export type Feature = (typeof Feature.strict)["Type"];
