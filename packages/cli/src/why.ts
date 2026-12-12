// "Why this format" as text: each picked part's format and the
// quality rule's reasons in order, each with the flag of the choice it
// comes from and how it judged this link, the ones that decided marked.

import type { Coded } from "@arroxy/client/text";
import { say } from "./say.ts";
import type { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

const verdictText = (r: Obj, all: ReadonlyArray<Obj>, w: Wording) => {
  switch (r["verdict"]) {
    case "met":
      return say("why.met");
    case "outranked": {
      const by = all.find((x) => x["code"] === r["by"]);
      return say("why.lostTo", {
        reason: by === undefined ? String(r["by"]) : w.code("rank_reason", by as Coded),
      });
    }
    case "not_offered":
      return say("why.notOffered");
    case "unknown":
      return say("why.unknown");
    default:
      return undefined;
  }
};

// Lines under a plan or a task, indented two spaces; none without picks.
export const picksText = (picks: ReadonlyArray<Obj> | undefined, w: Wording) =>
  (picks ?? []).flatMap((p) => {
    const reasons = (p["reasons"] as ReadonlyArray<Obj> | undefined) ?? [];
    // A part by its kind, and its id among the offer's parts where that says
    // more, as it does once a probe found two sound tracks.
    const kind = String(p["kind"]);
    const part = String(p["part"]);
    const what =
      p["thumbnail"] === true ? say("why.thumbnail") : part === kind ? kind : `${kind} ${part}`;
    const format = String(p["format"]);
    const head = `  ${
      p["format"] === undefined
        ? say("why.pickedNoFormat", { what })
        : p["by"] === "id"
          ? say("why.pickedFormatByYou", { what, format })
          : p["by"] === "seen"
            ? say("why.pickedFormatMatched", { what, format })
            : say("why.pickedFormatByRules", { what, format })
    }`;
    return [
      head,
      ...reasons.map((r) => {
        const reason = w.code("rank_reason", r as Coded);
        const from =
          typeof r["choice"] === "string"
            ? say("why.withFlag", { reason, flag: w.flag(r["choice"]) })
            : reason;
        const judged = verdictText(r, reasons, w);
        const mark = r["decided"] === true ? "* " : "  ";
        return `    ${mark}${judged === undefined ? from : say("why.withVerdict", { reason: from, verdict: judged })}`;
      }),
    ];
  });

// The legend for the mark, once under a list of picks that uses it.
export const decidedLegend = (picks: ReadonlyArray<Obj> | undefined) =>
  (picks ?? []).some((p) =>
    ((p["reasons"] as ReadonlyArray<Obj> | undefined) ?? []).some((r) => r["decided"] === true),
  )
    ? [`  * ${say("why.decided")}`]
    : [];
