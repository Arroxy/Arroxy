// `arroxy feedback send`: a report to Arroxy's maintainers from a
// terminal or an agent, through the feedback record's `send_report`, the
// action the app's form sends too:
// the person's words and, unless `--no-diagnostics`, the redacted
// diagnostics text the core shows in `arroxy feedback show`, and the contact
// the last report carried unless `--contact` says another.  The command reads
// that record first, so what it names is the text it was shown.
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
import { emit, exitCodes, Exit } from "./out.ts";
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

/** The `show` text of the feedback record: what a report carries beside the words. */
export const feedbackText = (r: Obj, w: Wording, withContact = true) => {
  const sites = sitesLine(r, w);
  const p = (r["platform"] ?? {}) as Obj;
  return [
    say("feedback.showHeading"),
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
    `  ${say("feedback.showDiagnostics")}`,
    ...laidOut(String(r["diagnostics"]))
      .split("\n")
      .map((l) => `    ${l}`),
  ].join("\n");
};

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
        "Leave out the diagnostics, which go as arroxy feedback show prints them, without titles, links or sign-ins",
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
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Show what would be sent and send nothing"),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const message = input.message === "-" ? fs.readFileSync(0, "utf8") : input.message;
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
      // The record's send, as the core composed it, with these values in its slots.
      const action = ((record["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
        (a) => a["code"] === "send_report",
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
        },
        (p) => p,
      );
      if (!("fills" in filled)) return yield* Effect.die(new Error("unfillable feedback send"));
      const w = yield* Wording;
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
              feedbackText(record, w, false)
                .split("\n")
                .slice(1, input.noDiagnostics ? 2 : undefined)
                .join("\n"),
            ].join("\n")
          : results.flatMap((r) => noticesText(w, r.notices as ReadonlyArray<Obj>, "")).join("\n"),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "Send feedback to Arroxy's maintainers, with no account; a report is deleted from our server after 30 days, and this computer keeps only the contact you gave",
  ),
);
