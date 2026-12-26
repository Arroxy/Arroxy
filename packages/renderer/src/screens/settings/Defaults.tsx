// The user's defaults as Settings shows them: the pinned ones on a page of
// their own, and each choice on the page a person looks for it (pages.ts), in
// sections that fold as every choice editor's do. One reading of the record
// serves every page, so a page shows at once and a search answers over all of
// them.
import { createContext, type ReactNode, useContext, useId, useRef } from "react";
import { hideWhenEmpty, useFind, useWhole } from "@/components/find";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  Card,
  Layers,
  Pinned,
  Refused,
  Section,
  useRowFocus,
  Waiting,
} from "@/screens/choices/ChoiceEditor";
import { ChoiceLine } from "@/screens/choices/ChoiceLine";
import { isSection } from "@/screens/choices/SectionIcon";
import { useDefaultsLayer } from "@/screens/profiles/EditPane";
import { useOffParts } from "@/store";
import { type Editor, editorOf } from "@/view/choiceEditor";
import type { Beneath } from "@/view/choices";
import { useEditLayer } from "@/view/editLayer";
import { usePins } from "@/view/pins";
import { parts, type Page } from "./pages";

const DefaultsCtx = createContext<
  | {
      readonly beneath: Beneath;
      readonly editor: Editor | undefined;
      readonly led: string | undefined;
      readonly onLeave: () => void;
    }
  | undefined
>(undefined);

/**
 * Reads the user's defaults for the pages under it. `query`: what Settings
 * finds; `led`: the choice a link or a find led to, whose row shows even where
 * it does nothing now or its section is closed, until the person closes that,
 * which `onLeave` hears.
 */
export function DefaultsProvider({
  query,
  led,
  onLeave,
  children,
}: {
  query: string;
  led: string | undefined;
  onLeave: () => void;
  children: ReactNode;
}) {
  const x = useText();
  const edit = useEditLayer();
  const pins = usePins();
  const off = useOffParts();
  const { beneath, ...layer } = useDefaultsLayer();
  const groups = parts.map(({ id, page, rows }) => ({
    id,
    name: x.t(
      id === "other"
        ? "settings.other"
        : isSection(id)
          ? `choices.group.${id}`
          : `settings.part.${id}`,
    ),
    under: `${x.t("settings.heading.defaults")} ${x.t(`settings.section.${page}`)}`,
    rows,
  }));
  const editor =
    beneath._tag === "waiting"
      ? undefined
      : editorOf(x, {
          ...layer,
          off,
          below: beneath.below,
          edit,
          led,
          query,
          groups,
          pins,
          pinnedStay: true,
        });
  return (
    <DefaultsCtx.Provider value={{ beneath, editor, led, onLeave }}>
      {children}
    </DefaultsCtx.Provider>
  );
}

// A row's score where its page shows whole for its name: how well the row fits itself counts too.
const useScored = (editor: Editor | undefined) => {
  const whole = useWhole();
  return (lines: Editor["lead"]) =>
    whole === undefined
      ? lines
      : lines.map((l) => ({
          ...l,
          score:
            whole.score +
            (editor?.found?.guessed === false
              ? (editor.found.lines.find((f) => f.key === l.key)?.score ?? 0)
              : 0),
        }));
};
const Lines = ({ of }: { of: Editor["lead"] }) =>
  of.map((l) => <ChoiceLine key={l.key} line={l} name={undefined} site={undefined} />);

/**
 * The sections of the user's defaults that stand on `page`, or only `only`;
 * what a search finds of them while Settings finds. `legend`: false where the
 * key to the rows' colours, and what the core refused, stand above already.
 */
export function Defaults({
  page,
  only,
  legend = true,
}: {
  page: Page;
  only?: string;
  legend?: boolean;
}) {
  const x = useText();
  const id = useId();
  const finding = useFind() !== "";
  const whole = useWhole();
  const root = useRef<HTMLDivElement>(null);
  const keepsFocus = useRowFocus(root);
  const held = useContext(DefaultsCtx);
  const scored = useScored(held?.editor);
  if (held === undefined) return null;
  const { beneath, editor, led, onLeave } = held;
  const mine = parts.filter((p) => p.page === page && (only === undefined || p.id === only));
  if (beneath._tag === "waiting" || editor === undefined)
    return <Waiting rows={Math.min(4, mine.flatMap((p) => p.rows).length)} />;
  const here = new Set(mine.flatMap((p) => p.rows.map((r) => r.key)));
  const found = editor.found?.lines.filter((l) => here.has(l.key)) ?? [];
  if (finding) {
    return found.length ? (
      <div className={cn("@container/choices", hideWhenEmpty)}>
        <Card>
          <Lines of={found} />
        </Card>
      </div>
    ) : null;
  }
  const sections = editor.sections.filter((s) => mine.some((p) => p.id === s.id));
  // Shown whole for its name, the page has the rows that do nothing now too, as any find does.
  const idle = whole
    ? found.filter((l) => !sections.some((s) => s.lines.some((o) => o.key === l.key)))
    : [];
  if (!sections.length && !idle.length) return null;
  return (
    <div ref={root} className="@container/choices flex flex-col gap-4" onFocus={keepsFocus}>
      {legend && beneath._tag === "failed" ? <Refused beneath={beneath} /> : null}
      {legend ? <Layers here="defaults" below={beneath.below} /> : null}
      {sections.map((s) => {
        const lines = <Lines of={scored(s.lines)} />;
        // A section named as its page is the page: its name isn't said twice, and it doesn't fold.
        return s.name === x.t(`settings.section.${page}`) ? (
          <section key={s.id} aria-labelledby={`${id}-${s.id}`}>
            <h2 id={`${id}-${s.id}`} tabIndex={-1} data-choices-section={s.id} className="sr-only">
              {s.name}
            </h2>
            <Card>{lines}</Card>
          </section>
        ) : (
          <Section
            key={s.id}
            section={s}
            level={2}
            starts
            finding={whole?.q}
            led={led !== undefined && s.lines.some((l) => l.key === led)}
            onLeave={onLeave}
            lines={(of) => <Lines of={scored(of)} />}
          />
        );
      })}
      {idle.length ? (
        <Card>
          <Lines of={scored(idle)} />
        </Card>
      ) : null}
    </div>
  );
}

/**
 * The pinned choices together, each with the pin that takes it off. A search
 * finds each on its own page, so where one names this page only those it
 * doesn't find there stand here, and none shows twice.
 */
export function PinnedDefaults() {
  const x = useText();
  const finding = useFind() !== "";
  const root = useRef<HTMLDivElement>(null);
  const keepsFocus = useRowFocus(root);
  const pins = usePins();
  const whole = useWhole();
  const held = useContext(DefaultsCtx);
  const scored = useScored(held?.editor);
  if (held === undefined || finding) return null;
  const { beneath, editor } = held;
  if (beneath._tag === "waiting" || editor === undefined) return <Waiting rows={4} />;
  const elsewhere =
    whole && editor.found?.guessed === false
      ? new Set(editor.found.lines.map((l) => l.key))
      : undefined;
  const lines = editor.lead.filter((l) => elsewhere?.has(l.key) !== true);
  return (
    <div ref={root} className="@container/choices flex flex-col gap-4" onFocus={keepsFocus}>
      {beneath._tag === "failed" ? <Refused beneath={beneath} /> : null}
      <Layers here="defaults" below={beneath.below} />
      <Pinned level={2} section="pinned" back={pins?.pins === undefined ? undefined : pins.back}>
        {lines.length ? (
          <Card>
            <Lines of={scored(lines)} />
          </Card>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">{x.t("settings.pinnedNone")}</p>
        )}
      </Pinned>
    </div>
  );
}
