// The controls of choices that take more than a menu: short buttons side by
// side, several boxes, and a name pattern.
import { useRef } from "react";
import { NameField } from "@arroxy/contract/values";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Line } from "@/store";
import type { Key } from "@/view/choices";
import { useLineText } from "@/view/refused";
import { buttonWords, valueText } from "@/view/value";
import { type NamePiece, useValueText } from "./words";

/**
 * A choice picked from a row of short buttons on a line under its name,
 * each with its hint. `inherited`: the words of a first button that reads
 * what the layers beneath give and unsets the choice here; an answer, which
 * always gives a value, has none. Ask is the last button where `values`
 * holds it.
 */
export function ButtonsField({
  choice,
  label,
  describedBy,
  values,
  picked,
  inherited,
  pressed,
  set,
}: {
  choice: Key;
  label: string;
  describedBy: string;
  values: ReadonlyArray<unknown>;
  picked: unknown;
  inherited?: string;
  /** The pressed button's colour: the layer's that gives the value. */
  pressed?: string;
  set: (v: unknown) => void;
}) {
  const x = useText();
  // Each value's button by its JSON, the first by a word no JSON is.
  const code = (v: unknown) => JSON.stringify(v);
  const beneath = "beneath";
  return (
    <ToggleGroup
      value={[picked === undefined ? beneath : code(picked)]}
      onValueChange={(v) => {
        if (v[0] === undefined) return;
        set(v[0] === beneath ? undefined : JSON.parse(v[0]));
      }}
      size="sm"
      variant="outline"
      spacing={0}
      className="flex-wrap"
      aria-label={label}
      aria-describedby={describedBy}
    >
      {inherited ? (
        <ToggleGroupItem value={beneath} className={pressed}>
          {inherited}
        </ToggleGroupItem>
      ) : null}
      {values.map((v) => {
        const words =
          v === "ask" ? { short: x.t("choices.askShort"), hint: "" } : buttonWords(x, choice, v);
        const props = {
          value: code(v),
          className: pressed,
          ...(v === "ask" ? { "aria-label": valueText(x, choice, "ask") } : {}),
        };
        return words.hint ? (
          <Hinted key={props.value} hint={words.hint} render={<ToggleGroupItem {...props} />}>
            {words.short}
          </Hinted>
        ) : (
          <ToggleGroupItem key={props.value} {...props}>
            {words.short}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/**
 * A choice that holds several values of a closed set, such as SponsorBlock's
 * segment types: a box for each value, ticked when `picked` holds it; each
 * tick or untick sets the whole list, in `values`' order.
 */
export function SeveralField({
  choice,
  label,
  describedBy,
  values,
  picked,
  hideLabel = true,
  set,
}: {
  choice: Key;
  label: string;
  describedBy?: string;
  values: ReadonlyArray<string>;
  picked: ReadonlyArray<unknown>;
  /** The label is said by the row around it; only screen readers need it here. */
  hideLabel?: boolean;
  set: (v: ReadonlyArray<string>) => void;
}) {
  const show = useValueText();
  return (
    <fieldset aria-describedby={describedBy || undefined}>
      <legend className={cn("mb-2 text-sm font-semibold", hideLabel && "sr-only")}>{label}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(10rem*var(--words))),1fr))] gap-x-4 gap-y-3 py-1">
        {values.map((v) => (
          <Label key={v} row className="cursor-pointer gap-2 text-sm">
            <Checkbox
              checked={picked.includes(v)}
              onCheckedChange={(on) =>
                set(values.filter((w) => (w === v ? on : picked.includes(w))))
              }
            />
            {show(choice, [v])}
          </Label>
        ))}
      </div>
    </fieldset>
  );
}

const fields = NameField.strict.literals;

/**
 * A name template, the file's or a folder level's: typed, or built by
 * clicking its fields, which go in at the caret. Empty uses the template
 * beneath, shown as the placeholder; a field clicked there starts a name of
 * its own, as typing does, rather than add to the placeholder's.
 * Whether the core takes it is the core's to say (`invalid`); the name it
 * makes for this download is `plan`'s.
 */
export function TemplateField({
  label,
  describedBy,
  value,
  inherited,
  invalid,
  name,
  set,
}: {
  label: string;
  describedBy: string;
  value: string;
  inherited: string | undefined;
  invalid: Line | undefined;
  name: ReadonlyArray<NamePiece> | undefined;
  set: (v: unknown) => void;
}) {
  const x = useText();
  const lineText = useLineText();
  const ref = useRef<HTMLInputElement>(null);
  const insert = (f: string) => {
    const el = ref.current;
    const base = value;
    const at = el && value ? (el.selectionStart ?? base.length) : base.length;
    const end = el && value ? (el.selectionEnd ?? at) : at;
    // A field right after another gets a space, so two never run together.
    const gap = /[^\s/([{_-]$/.test(base.slice(0, at)) ? " " : "";
    const next = `${base.slice(0, at)}${gap}{${f}}${base.slice(end)}`;
    set(next);
    requestAnimationFrame(() => {
      el?.focus();
      const caret = at + gap.length + f.length + 2;
      el?.setSelectionRange(caret, caret);
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <Input
        ref={ref}
        className="h-8 font-mono text-xs"
        dir="ltr"
        aria-label={label}
        aria-describedby={describedBy || undefined}
        aria-invalid={invalid ? true : undefined}
        value={value}
        placeholder={inherited ?? x.t("choices.automatic")}
        onChange={(e) => set(e.target.value || undefined)}
      />
      {invalid ? <p className="text-xs text-destructive">{lineText(invalid)}</p> : null}
      <div className="flex flex-wrap gap-1" role="group" aria-label={x.t("template.fields")}>
        {fields.map((f) => (
          <Hinted
            key={f}
            hint={x.t("template.adds", { field: `{${f}}` })}
            render={
              <Button
                variant="outline"
                size="xs"
                onClick={() => insert(f)}
                className="rounded-md px-1.5 font-normal"
              />
            }
          >
            {x.t(`nameField.${f}`)}
          </Hinted>
        ))}
      </div>
      {name?.length ? (
        <p className="text-xs text-muted-foreground">
          {x.t("template.preview")}{" "}
          <bdi dir="ltr" className="font-mono">
            {name.map((p, i) =>
              // A field not known yet reads as its words, as the Choices tab shows it.
              p.field && p.state !== "present" ? (
                <span key={i} className="rounded bg-muted px-0.5 text-foreground/70">
                  {`‹${x.t(`nameField.${p.field}`)}›`}
                </span>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </bdi>
        </p>
      ) : null}
    </div>
  );
}
