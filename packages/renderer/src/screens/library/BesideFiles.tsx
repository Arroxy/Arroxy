// The documents that lie beside a lesson of the person's own, or beside a
// section's or a course's lessons, such as PDFs: a row of small buttons under
// the picture of its details, and on the course's page.
import { File, FileArchive, FileSpreadsheet, FileText, MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ActionIcon } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { type Action, type BesideFile, type LibraryItem, useBeside } from "@/store";
import { actionKey, useAct, useActionText } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import { documentShown, useItemPane } from "@/view/nav";

/** How many stand in the row until the rest are asked for. */
const FIRST = 6;

const offered = (f: BesideFile, code: string) =>
  (f.actions as ReadonlyArray<Action>).find((a) => a.code === code);

/**
 * What a press on a document does, the one place that says it: one Arroxy `shows`, a PDF,
 * is read here, in the place of the details; any other opens in the app this computer opens
 * such files with, or is shown in its folder where the core opens none of its kind.  None
 * while its drive is away, when the core offers nothing on it.
 */
const pressOf = (f: BesideFile): "read" | Action | undefined =>
  f.shows && f.actions.length > 0 ? "read" : (offered(f, "open_file") ?? offered(f, "show_folder"));

// The document the person goes back from, whose button takes the focus again.
let cameFrom: string | undefined;
/** Shows the details again that the document took the place of. */
export const leaveDocument = () => {
  cameFrom = documentShown.get()?.file.ref.id;
  documentShown.set(undefined);
};

const icons: { readonly [ending: string]: typeof File } = {
  zip: FileArchive,
  xls: FileSpreadsheet,
  xlsx: FileSpreadsheet,
};
const iconOf = (name: string) => icons[name.split(".").at(-1)!.toLowerCase()] ?? FileText;

export function BesideFiles({ item }: { item: LibraryItem }) {
  const x = useText();
  const beside = useBeside(item.ref);
  const [all, setAll] = useState(false);
  if (beside === undefined) return null;
  // The one the person comes back from shows too.
  if (!all && beside.files.findIndex((f) => f.ref.id === cameFrom) >= FIRST) setAll(true);
  // One more than fits takes no more room than the button for it.
  const few = all || beside.files.length <= FIRST + 1;
  const files = few ? beside.files : beside.files.slice(0, FIRST);
  const rest = beside.count - files.length;
  return (
    <div
      role="group"
      aria-label={x.t("library.details.beside")}
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {files.map((f) => (
        <Document key={f.ref.id} of={keyOf(item.ref)} f={f} />
      ))}
      {rest === 0 ? null : few ? (
        <span className="text-xs text-muted-foreground">
          {x.t("library.details.besideRest", { count: rest })}
        </span>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {x.t("library.details.besideMore", { count: rest })}
        </Button>
      )}
    </div>
  );
}

/** `of`: the key of what it lies beside, whose details it shows in the place of. */
function Document({ of, f }: { of: string; f: BesideFile }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const pane = useItemPane();
  const press = pressOf(f);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (cameFrom !== f.ref.id) return;
    cameFrom = undefined;
    button.current?.focus();
  }, [f.ref.id]);
  const Icon = iconOf(f.name);
  return (
    <ButtonGroup className="max-w-full min-w-0">
      <Hinted
        hint={x.joined([
          press === "read" ? x.t("library.pdf.read") : press && label(press),
          f.name,
        ])}
        render={
          <Button
            ref={button}
            size="sm"
            variant="outline"
            className="min-w-0 shrink"
            // Its drive is away.
            disabled={press === undefined}
            onClick={() => {
              if (press === "read") {
                pane.show(of);
                documentShown.set({ of, file: f });
              } else if (press) void act(press);
            }}
          />
        }
      >
        <Icon aria-hidden />
        <bdi className="max-w-56 truncate">{f.name}</bdi>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {x.bytes(f.size)}
        </span>
      </Hinted>
      {f.actions.length === 0 ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={x.t("queue.moreFor", { title: f.name })}
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
            {(f.actions as ReadonlyArray<Action>).map((a) => (
              <DropdownMenuItem key={actionKey(a)} onClick={() => void act(a)}>
                <ActionIcon code={a.code} />
                {label(a)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </ButtonGroup>
  );
}
