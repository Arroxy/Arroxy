// What to make of a link that has none of the kind its profile, or its own
// kind, asks for: the options the core offers, each a profile or a kind that
// fits what the link has, as cards. The core preselects one, so the answer
// as it stands is that one; the pick fills the answer's slot like any other.
// On a list's question (`entries`), where no profile is chosen for the person,
// "Skip them" stands until one is picked: it fills nothing and the entries
// are turned away as they were.
import { type ReactNode, useId, useState } from "react";
import { choiceValueText } from "@arroxy/client/text";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { CodedText } from "@/components/coded";
import { useText } from "@/i18n";
import { useStore } from "@/store";
import { profileIcon } from "@/screens/profiles/ProfileSwitcher";
import { profileName, shownProfilesOf } from "@/view/profile";
import { groupName, profilesByGroup } from "@/view/profileGroups";
import { bareWords, makesText } from "@/view/value";
import type { Prompt } from "@/view/question";

type Missing = Extract<Prompt, { _tag: "missing" }>;

// "Skip them"'s value among the profiles'.
const SKIP = "\u0000skip";

export function MissingPicker({
  p,
  value,
  onPick,
}: {
  p: Missing;
  value?: unknown;
  onPick: (value: string | null) => void;
}) {
  const x = useText();
  const legend = useId();
  const [picked, setPicked] = useState<string | undefined>(
    typeof value === "string" ? value : p.entries === undefined ? p.preselected : SKIP,
  );
  const s = useStore();
  const profiles = p.from === "profile" ? shownProfilesOf(s.profiles) : [];
  // Each option a card of its profile's icon and name, in the groups the
  // profile picker arranges; an option no profile of this window's names
  // (a newer core's), or a kind, is a plain row under them.
  const byKey = new Map<string, (typeof profiles)[number]>(profiles.map((q) => [q.ref.key, q]));
  const offered = new Set<string>(p.options.map((o) => o.value));
  const groups = profilesByGroup(
    s.profileGroups,
    profiles.filter((q) => offered.has(q.ref.key)),
    { hideEmpty: true },
  );
  const grouped = new Set<string>(groups.flatMap((g) => g.profiles.map((q) => q.ref.key)));
  const row = (value: string, name: string, icon?: ReactNode, makes?: string) => (
    <Label
      key={value}
      row
      className="cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 has-data-checked:bg-primary/5"
    >
      <RadioGroupItem value={value} />
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <bdi className="truncate">{name}</bdi>
        {makes ? <span className="text-xs text-muted-foreground">{makes}</span> : null}
      </span>
      {value === p.preselected ? (
        <Badge variant="secondary" className="text-2xs">
          {x.t("question.suggested")}
        </Badge>
      ) : null}
    </Label>
  );
  // What the entries lack, as the core's reason names it, such as the sound
  // of silent clips asked as video.
  const lacks = String(p.why.params?.["kind"] ?? p.kind);
  return (
    <fieldset className="flex flex-col gap-2" aria-labelledby={legend}>
      <legend id={legend} className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">
          {p.entries === undefined ? (
            <CodedText kind="reason" c={p.why} />
          ) : (
            x.t("question.missing.entriesTitle", {
              count: p.entries,
              kind: x.t(`question.missing.kinds.${lacks}`, { defaultValue: lacks }),
            })
          )}
        </span>
        <span className="text-muted-foreground">
          {x.t(p.entries === undefined ? "question.missing.has" : "question.missing.entriesHas", {
            ...(p.entries === undefined ? {} : { count: p.entries }),
            has: new Intl.ListFormat(x.lang).format(
              p.has.map((k) => x.t(`question.missing.kinds.${k}`, { defaultValue: k })),
            ),
          })}{" "}
          {x.t(
            p.entries !== undefined
              ? "question.missing.asksEntries"
              : p.from === "profile"
                ? "question.missing.asksProfile"
                : "question.missing.asksKind",
          )}
        </span>
      </legend>
      <RadioGroup
        value={picked}
        onValueChange={(v) => {
          setPicked(v as string);
          onPick(v === SKIP ? null : (v as string));
        }}
        className="gap-3"
      >
        {p.skip ? (
          <div className="rounded-lg border">{row(SKIP, x.t("question.missing.skip"))}</div>
        ) : null}
        {groups.map((g) => (
          <section
            key={g.key}
            aria-label={g.group ? groupName(x.t, g.group) : undefined}
            className="flex flex-col gap-1"
          >
            {g.group ? (
              <p aria-hidden className="px-1 text-xs font-medium text-muted-foreground">
                {groupName(x.t, g.group)}
              </p>
            ) : null}
            <div className="rounded-lg border">
              {g.profiles.map((q) => {
                const Icon = profileIcon(q);
                return row(
                  q.ref.key,
                  profileName(x.t, q),
                  <Icon className="size-4 shrink-0 text-primary" aria-hidden />,
                );
              })}
            </div>
          </section>
        ))}
        {p.options.some((o) => !grouped.has(o.value)) ? (
          <div className="rounded-lg border">
            {p.options
              .filter((o) => !grouped.has(o.value))
              .map((o) => {
                if (p.from === "choice")
                  return row(
                    o.value,
                    choiceValueText(x.t, "kind", o.value, o.message),
                    undefined,
                    makesText(bareWords(x), "kind", o.value),
                  );
                const profile = byKey.get(o.value);
                return row(o.value, profile ? profileName(x.t, profile) : o.message);
              })}
          </div>
        ) : null}
      </RadioGroup>
    </fieldset>
  );
}
