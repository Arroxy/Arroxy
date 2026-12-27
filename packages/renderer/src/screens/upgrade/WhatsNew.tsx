// What's new, in the side pane beside any screen: what changed since the
// version the person last saw, as the core's record lists it, with the
// running version's page for the whole of it.  The text is the core's plain
// text, shown as it is; each kind's heading is the catalog's.

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { codeKey } from "@arroxy/client/text";
import { Pane } from "@/components/pane";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { isolatedMarks } from "@/lib/direction";
import { type NotesRead, useStore } from "@/store";
import { Retry } from "./Retry";

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly record: NotesRead };

export function WhatsNew({ onClose }: { onClose: () => void }) {
  const x = useText();
  const s = useStore();
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [round, setRound] = useState(0);

  // Read anew each time the pane opens, on Try again, and when What's new's
  // line goes or comes, since the releases listed are those it stands for.
  const standing = s.queue.notices.some((n) => n.code === "updated" || n.code === "updated_asks");
  useEffect(() => {
    let live = true;
    s.notes(x.lang).then(
      (record) => live && setLoaded({ _tag: "ready", record }),
      () => live && setLoaded({ _tag: "failed" }),
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds, so with `s`
    // here the notes were asked for again on each change; they change with
    // the language and with What's new's line alone.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the notes change only with the language and What's new's line
  }, [x.lang, standing, round]);

  const frame = {
    title: x.t("whatsNew.title"),
    context: x.t("whatsNew.context", { version: s.queue.daemon.app }),
    closeLabel: x.t("whatsNew.close"),
    onClose,
  };
  if (loaded._tag !== "ready")
    return (
      <Pane {...frame}>
        <div role="status" className="flex items-center gap-2 p-4 text-sm">
          {loaded._tag === "loading" ? <Spinner aria-hidden /> : null}
          {x.t(loaded._tag === "loading" ? "whatsNew.loading" : "whatsNew.noCore")}
        </div>
        {loaded._tag === "failed" ? (
          <Retry
            label={x.t("whatsNew.retry")}
            again={round > 0}
            onRetry={() => {
              setLoaded({ _tag: "loading" });
              setRound((n) => n + 1);
            }}
          />
        ) : null}
      </Pane>
    );

  const { record } = loaded;
  // The running version may ship no notes of its own among those it lists.
  const own = record.releases.some((release) => release.version === record.version);
  return (
    <Pane {...frame} readable>
      <div className="flex flex-col gap-6 p-4 text-sm break-words">
        {/^https:\/\//i.test(record.page) ? (
          <a
            className="inline-flex w-fit items-center gap-1.5 rounded-sm underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            href={record.page}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink className="size-4" aria-hidden />
            {x.t("whatsNew.page", { version: record.version })}
          </a>
        ) : null}
        {own ? null : <p>{x.t("whatsNew.none", { version: record.version })}</p>}
        {record.releases.map((release, r) => (
          <section
            key={release.version}
            className={r === 0 ? "flex flex-col gap-3" : "flex flex-col gap-3 border-t pt-6"}
          >
            <h3 className="text-base font-semibold">
              {x.t("whatsNew.version", { version: release.version })}
            </h3>
            {release.intro.map((paragraph, i) => (
              <p key={i} dir="auto">
                {isolatedMarks(paragraph, x.lang)}
              </p>
            ))}
            {release.sections.map((section) => (
              <div key={section.kind} className="flex flex-col gap-1.5">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {x.t(codeKey("value", `NoteKind.${section.kind}`), {
                    defaultValue: section.kind,
                  })}
                </h4>
                <ul className="flex list-disc flex-col gap-1.5 ps-5">
                  {section.entries.map((entry, i) => (
                    <li key={i} dir="auto">
                      {entry.lead === undefined ? null : (
                        <span className="font-medium">{isolatedMarks(entry.lead, x.lang)} </span>
                      )}
                      {isolatedMarks(entry.text, x.lang)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Pane>
  );
}
