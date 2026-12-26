// The links a feedback send may carry.  The core skips a send that names
// links with no yes to them (`links_unconfirmed`), and that yes is the
// person's, never the agent's: where the host shows forms, the adapter asks
// them itself and drops a yes the agent wrote; elsewhere the agent is told
// to ask, with each title and link, and its word has to be taken.

import type { Ask, Response } from "./wait.ts";
import { oneLine, pageWords } from "./pageWords.ts";
import { unwrap } from "./untrusted.ts";

type Obj = { readonly [k: string]: unknown };
interface Linked {
  readonly task: string;
  readonly title: string;
  readonly link: string;
}

/** The downloads whose links the core skipped a send for, their text marked as a site's; none for any other report. */
export const linksSkip = (report: Obj): ReadonlyArray<Obj> | undefined => {
  const skips = ((report["results"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap(
    (r) => (r["skipped"] as ReadonlyArray<Obj> | undefined) ?? [],
  );
  const params = skips.find((s) => s["code"] === "links_unconfirmed")?.["params"];
  return (params as Obj | undefined)?.["links"] as ReadonlyArray<Obj> | undefined;
};

// `payload` with each feedback send's patch as `change` makes it.
const inSends = (payload: Obj, change: (patch: Obj) => Obj): Obj =>
  !Array.isArray(payload["batch"])
    ? payload
    : {
        ...payload,
        batch: (payload["batch"] as ReadonlyArray<Obj>).map((item) =>
          (item?.["ref"] as Obj | undefined)?.["_tag"] === "feedback" &&
          typeof item["patch"] === "object" &&
          item["patch"] !== null
            ? { ...item, patch: change(item["patch"] as Obj) }
            : item,
        ),
      };
const without = (patch: Obj, ...keys: ReadonlyArray<string>): Obj =>
  Object.fromEntries(Object.entries(patch).filter(([k]) => !keys.includes(k)));

/**
 * Whether `payload` sends links beside another write.  A form for them comes
 * back as the whole call again, which would make the other write twice.
 */
export const linksAmongOthers = (payload: Obj): boolean => {
  const batch = payload["batch"];
  return (
    Array.isArray(batch) &&
    batch.length > 1 &&
    batch.some(
      (item: Obj) => ((item?.["patch"] as Obj | undefined)?.["links"] ?? undefined) !== undefined,
    )
  );
};

/** `payload` without a yes to links the agent wrote itself. */
export const noOwnYes = (payload: Obj): Obj => inSends(payload, (p) => without(p, "linksOk"));

/** The form that puts `links` to the person, and what comes back with their answer. */
export const linksForm = (links: ReadonlyArray<Obj>): readonly [form: Ask["form"], state: Obj] => {
  const shown = unwrap(links) as ReadonlyArray<Linked>;
  return [
    {
      message: [
        "Send these links to Arroxy's developers with the report? They help find what went wrong. A report is deleted from our server after 30 days.",
        // One never looked up is titled by its link, which is then said once.
        ...shown.map((l) =>
          l.title === l.link
            ? oneLine(l.link)
            : `${pageWords(l.title, "A download")}: ${oneLine(l.link)}`,
        ),
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          links: {
            type: "string",
            title: "The report",
            oneOf: [
              { const: "with", title: "Send with the links" },
              { const: "without", title: "Send without the links" },
            ],
          },
        },
        required: ["links"],
      },
    },
    { links: shown.map((l) => l.task) },
  ];
};

/**
 * `payload` as the person's answer to that form leaves it: with their yes to
 * the very links they were shown, or without any; none when they closed the
 * form, which sends nothing.
 */
export const answeredLinks = (payload: Obj, state: unknown, r: Response): Obj | undefined => {
  if (r.action !== "accept") return undefined;
  const ids = (state as { readonly links?: ReadonlyArray<string> }).links ?? [];
  if (r.content?.["links"] === "with")
    return inSends(payload, (p) => ({ ...p, linksOk: ids.map((id) => ({ _tag: "task", id })) }));
  return r.content?.["links"] === "without"
    ? inSends(payload, (p) => without(p, "links", "linksOk"))
    : undefined;
};
