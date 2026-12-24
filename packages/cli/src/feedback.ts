// `arroxy feedback send`: a report to Arroxy's maintainers from a
// terminal or an agent, through the feedback record's `send_report`, the
// action the app's form sends too:
// the person's words and, unless `--no-diagnostics`, the redacted
// diagnostics text the core shows in `arroxy feedback show`, and the contact
// the last report carried unless `--contact` says another; and the links of
// the last downloads, only those the person says yes to (`linksToSend`).  The
// command reads that record first, so what it names is the text it was shown.
// `--attach` adds up to the record's limit of screenshots, each a WebP file:
// the core strips and checks them, the command only sees that a file is one,
// since the core would refuse anything else with words that name no tool.

import * as fs from "node:fs";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { forward, read } from "@arroxy/contract/decode";
import { systemName } from "@arroxy/client/names";
import { fillSlots } from "@arroxy/client/slots";
import { WriteReport } from "@arroxy/contract/calls";
import { Core, refused } from "./fixed.ts";
import { ask, canAsk, emit, exitCodes, Exit, stdinText } from "./out.ts";
import { absentText, noticesText, reportWrite } from "./report.ts";
import { language, say } from "./say.ts";
import { usageSay } from "./values.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };

// The core's text reaches a terminal with its line breaks made spaces (a
// text it prints is printable, `main.ts`), which JSON reads the same; laid
// out again as the core writes it.
const laidOut = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

// The downloads whose link a report may carry, as the record gives them.
interface Linked {
  readonly task: { readonly id: string } & Obj;
  readonly title: string;
  readonly link: string;
}
const linksOf = (r: Obj) => (r["links"] as ReadonlyArray<Linked> | undefined) ?? [];
// One never looked up is titled by its link, which is then said once.
const linkLines = (links: ReadonlyArray<Linked>, indent: string) =>
  links.map((l) => `${indent}${l.task.id}  ${l.title === l.link ? "" : `${l.title}: `}${l.link}`);

// The links a send carries: those the flags name, else those the person says
// yes to at a terminal, where no answer is taken for one.  With nobody to
// ask, none go, and the person is told how to be asked.  No flag means all of
// them: a download that ended since they were shown would go unseen.
const linksToSend = (
  record: Obj,
  input: {
    readonly links: ReadonlyArray<string>;
    readonly noLinks: boolean;
    readonly dryRun: boolean;
  },
) =>
  Effect.gen(function* () {
    const offered = linksOf(record);
    if (input.links.length > 0) {
      if (input.noLinks) return yield* usageSay("feedback.linksEither", { help: HELP });
      const stray = input.links.find((id) => !offered.some((l) => l.task.id === id));
      return stray === undefined
        ? offered.filter((l) => input.links.includes(l.task.id))
        : yield* usageSay("feedback.noSuchLink", { id: stray });
    }
    if (input.noLinks || input.dryRun || offered.length === 0) return [];
    if (!(yield* canAsk)) {
      yield* emit("status", { code: "links_not_asked" }, () => say("feedback.linksNotAsked"));
      return [];
    }
    yield* emit("status", { code: "links", links: offered }, () =>
      [say("feedback.linksHeading"), ...linkLines(offered, "  ")].join("\n"),
    );
    // Input that ended answers with empty lines, which say neither.
    for (let tries = 0; tries < 3; tries++) {
      const typed = (yield* ask(`${say("feedback.linksAsk")} [y/n] `)).trim();
      if (/^y(es)?$/i.test(typed)) return offered;
      if (/^no?$/i.test(typed)) return [];
    }
    yield* emit("error", { code: "links_unanswered" }, () => say("feedback.linksUnanswered"));
    return yield* new Exit({ code: exitCodes.failed });
  });

// The sites the diagnostics name, as a line; none when they tell of no download.
const sitesLine = (r: Obj, w: Wording) => {
  const sites = r["sites"] as
    | { readonly named: ReadonlyArray<string>; readonly others?: true }
    | undefined;
  if (sites === undefined) return undefined;
  const names = [
    ...sites.named.map((s) => w.name.site(s)),
    ...(sites.others === true ? [say("feedback.anotherSite")] : []),
  ];
  return say("feedback.sites", {
    sites: new Intl.ListFormat(language(), { type: "unit" }).format(names),
  });
};

// What a report carries beside the words, a line for each part `r` has.
const feedbackLines = (r: Obj, w: Wording, withContact: boolean): ReadonlyArray<string> => {
  const sites = sitesLine(r, w);
  const p = (r["platform"] ?? {}) as Obj;
  return [
    `  ${say("feedback.showPlatform", {
      app: String(r["app"]),
      os: systemName(String(p["os"])),
      release: String(p["release"]),
      arch: String(p["arch"]),
      language: String(r["language"]),
    })}`,
    ...(r["contact"] === undefined || !withContact
      ? []
      : [`  ${say("feedback.showContact", { contact: String(r["contact"]) })}`]),
    ...(sites === undefined ? [] : [`  ${sites}`]),
    ...(linksOf(r).length === 0
      ? []
      : [`  ${say("feedback.showLinks")}`, ...linkLines(linksOf(r), "    ")]),
    ...(r["diagnostics"] === undefined
      ? []
      : [
          `  ${say("feedback.showDiagnostics")}`,
          ...laidOut(String(r["diagnostics"]))
            .split("\n")
            .map((l) => `    ${l}`),
        ]),
  ];
};
/** The `show` text of the feedback record. */
export const feedbackText = (r: Obj, w: Wording) =>
  [say("feedback.showHeading"), ...feedbackLines(r, w, true)].join("\n");

export const noAddress = say("feedback.noAddress", { link: APP_LINKS.feedback });

// A WebP file's first bytes: `RIFF`, four of size, `WEBP`.
const isWebp = (b: Buffer) =>
  b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";

const HELP = "arroxy feedback send --help";

export const feedbackSend = Command.make(
  "send",
  {
    message: Argument.String("message").pipe(
      Argument.withDescription("What you want to tell the maintainers, or - to read it from stdin"),
    ),
    contact: Flag.String("contact").pipe(
      Flag.withDescription(
        "An email or a handle, only if you want an answer; the last one you sent is used again, and an empty one sends none",
      ),
      Flag.optional,
    ),
    noDiagnostics: Flag.Boolean("no-diagnostics").pipe(
      Flag.withDescription(
        "Leave out the diagnostics, which go as arroxy feedback show prints them, without titles, links or sign-ins; links are asked about apart",
      ),
      Flag.withDefault(false),
    ),
    about: Flag.String("about").pipe(
      Flag.withDescription(
        "The download the report is about, as arroxy task list shows it: the diagnostics say first how it went",
      ),
      Flag.optional,
    ),
    attach: Flag.String("attach").pipe(
      Flag.withDescription(
        "A screenshot, a plain WebP file (cwebp -metadata none in.png -o out.webp); repeat it for up to 3",
      ),
      Flag.atLeast(0),
    ),
    links: Flag.String("links").pipe(
      Flag.withDescription(
        "Only once the person whose downloads they are agreed: send the link of one that arroxy feedback show lists, by its id; repeat it for more. A terminal asks when neither this nor --no-links is given",
      ),
      Flag.atLeast(0),
    ),
    noLinks: Flag.Boolean("no-links").pipe(
      Flag.withDescription("Send no links, without asking"),
      Flag.withDefault(false),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Show what would be sent and send nothing"),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const message = input.message === "-" ? yield* Effect.promise(stdinText) : input.message;
      if (message.trim() === "") return yield* usageSay("feedback.writeSomething");
      const record = (yield* core.call("get", {
        ref: {
          _tag: "feedback",
          ...(Option.isSome(input.about) ? { about: input.about.value } : {}),
        },
      })) as Obj;
      if (record["_tag"] === "absent") {
        yield* emit("error", { code: "no_feedback" }, () => noAddress);
        return yield* new Exit({ code: exitCodes.failed });
      }
      // The core takes a download that is gone for a report about none, which
      // a mistyped id would pass as too.
      if (Option.isSome(input.about)) {
        const task = (yield* core.call("get", {
          ref: { _tag: "task", id: input.about.value },
        })) as Obj;
        if (task["_tag"] === "absent") {
          yield* emit("record", task, () => absentText("task", task, true));
          return yield* new Exit({ code: exitCodes.failed });
        }
      }
      const contact = Option.isSome(input.contact)
        ? input.contact.value.trim()
        : (record["contact"] as string | undefined);
      // What a report may carry, as the core says; read only for screenshots.
      const limits = record["images"] as {
        readonly count: number;
        readonly bytes: number;
      };
      if (input.attach.length > 0 && input.attach.length > limits.count)
        return yield* usageSay("feedback.tooManyScreenshots", {
          max: limits.count,
          given: input.attach.length,
          help: HELP,
        });
      const images: Array<string> = [];
      for (const file of input.attach) {
        const unreadable = () => usageSay("feedback.cantRead", { file, help: HELP });
        // The size first, so a huge file is never read into memory.
        const size = yield* Effect.try(() => fs.statSync(file).size).pipe(Effect.catch(unreadable));
        if (size > limits.bytes)
          return yield* usageSay("feedback.tooBig", { file, bytes: limits.bytes, help: HELP });
        const bytes = yield* Effect.try(() => fs.readFileSync(file)).pipe(Effect.catch(unreadable));
        if (!isWebp(bytes)) return yield* usageSay("feedback.notWebp", { file, help: HELP });
        images.push(bytes.toString("base64"));
      }
      const w = yield* Wording;
      const links = yield* linksToSend(record, input);
      // The record's send, as the core composed it, with these values in its slots.
      const code = links.length === 0 ? "send_report" : "send_report_with_links";
      const action = ((record["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
        (a) => a["code"] === code,
      );
      if (action === undefined) {
        yield* emit("error", { code: "no_feedback" }, () => noAddress);
        return yield* new Exit({ code: exitCodes.failed });
      }
      const filled = fillSlots(
        action,
        {
          message,
          ...(contact === undefined ? {} : { contact }),
          diagnostics: !input.noDiagnostics,
          images,
          links: links.map((l) => l.task),
        },
        (p) => p,
      );
      if (!("fills" in filled)) return yield* Effect.die(new Error("unfillable feedback send"));
      const sites = input.noDiagnostics || input.dryRun ? undefined : sitesLine(record, w);
      if (sites !== undefined)
        yield* emit("status", { code: "report_names_sites", sites: record["sites"] }, () => sites);
      const sent = forward(action["call"] as never, filled.fills as never);
      const answer = yield* core.call(sent.method, {
        ...sent.payload,
        ...(input.dryRun ? { dryRun: true } : {}),
      });
      const sentContact = contact === undefined || contact === "" ? undefined : contact;
      const { results } = read(WriteReport, answer);
      if (results.some((r) => r.outcome === "refused")) return yield* reportWrite(answer);
      yield* emit("write", answer, () =>
        input.dryRun
          ? [
              say("feedback.dryRun"),
              `  ${say("feedback.dryMessage", { message: message.trim() })}`,
              ...(sentContact === undefined
                ? []
                : [`  ${say("feedback.dryContact", { contact: sentContact })}`]),
              ...(images.length === 0
                ? []
                : [`  ${say("feedback.dryScreenshots", { count: images.length })}`]),
              ...(links.length === 0
                ? []
                : [`  ${say("feedback.dryLinks")}`, ...linkLines(links, "    ")]),
              // Those the flags answered for stand above, or don't go.
              ...feedbackLines(
                {
                  ...record,
                  ...(input.noLinks || links.length > 0 ? { links: undefined } : {}),
                  ...(input.noDiagnostics ? { diagnostics: undefined, sites: undefined } : {}),
                },
                w,
                false,
              ),
            ].join("\n")
          : results.flatMap((r) => noticesText(w, r.notices as ReadonlyArray<Obj>, "")).join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Send feedback to Arroxy's maintainers, with no account; a report is deleted from our server after 30 days, and this computer keeps only the contact you gave",
  ),
);
