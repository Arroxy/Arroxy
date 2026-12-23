// Editing a profile or your defaults is the side pane beside the screen the
// user is on, with Done, which returns there, and for a profile Open in
// Profiles. It holds the choice editor on the layer's live record, as Profiles
// and Settings do, so a change is an `edit` the moment it is made.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { codeKey } from "@arroxy/client/text";
import { Pane, SplitButton } from "@/components/pane";
import { type Profile, useKindUses, useStore } from "@/store";
import { useText } from "@/i18n";
import {
  ChoiceEditor,
  type Draft,
  useLayerName,
  useValueText,
} from "@/screens/choices/ChoiceEditor";
import { beneathFrom, choiceGroups, type Key } from "@/view/choices";
import { useMakeDefault } from "@/view/makeDefault";
import { useLiveLayer } from "@/view/layer";
import { useGo } from "@/view/nav";
import { profileName, profileNameOf } from "@/view/profile";
import { EditAtCtx, type EditTarget } from "@/view/editLayer";

// The choices a user changes most, shown first under Your defaults; the rest follow, folded by group.
const everyday = ["folder", "kind", "quality.height", "subtitles.languages"] as const;

/** The user's defaults as their editor shows them: the everyday choices, then the rest folded by group. */
export function DefaultsEditors() {
  const s = useStore();
  const layerName = useLayerName();
  const own = (s.defaults.spec.choices ?? {}) as Draft;
  const layer = useLiveLayer(s.defaults.ref, s.defaults.revision, own);
  const x = useText();
  const show = useValueText();
  // A row profiles set too never reaches their downloads: the device's own
  // profile says what it sets, the others are named.
  const notes = Object.fromEntries(
    // An older core names only the device's own profile.
    [
      ...new Set(
        [...(s.defaults.setBy ?? []), ...(s.defaults.overridden ?? [])].map((o) => o.choice),
      ),
    ].map((choice) => {
      const own = s.defaults.overridden?.find((o) => o.choice === choice);
      const others = (s.defaults.setBy ?? [])
        .filter((o) => o.choice === choice && o.profile !== own?.profile)
        .map((o) => profileNameOf(x.t, s.profiles, o.profile));
      const many = others.length > 3;
      return [
        choice,
        [
          own &&
            x.t("choices.profileSets", {
              profile: profileNameOf(x.t, s.profiles, own.profile),
              value: show(own.choice as Parameters<typeof show>[0], own.value),
            }),
          others.length > 0 &&
            x.t(many ? "choices.manySet" : "choices.othersSet", {
              count: others.length,
              names: new Intl.ListFormat(x.lang).format(many ? others.slice(0, 2) : others),
            }),
        ]
          .filter(Boolean)
          .join(" · "),
      ];
    }),
  );
  const common = {
    notes,
    values: layer.values,
    beneath: beneathFrom(layer.answer, layer.plan?.choices, "defaults", layerName),
    onChange: layer.onChange,
    here: "defaults" as const,
  };
  return (
    <>
      <ChoiceEditor {...common} only={everyday} />
      <ChoiceEditor {...common} rest={everyday} folded="kept" />
    </>
  );
}

/** A profile's choices as their editor shows them: the everyday ones, then the rest folded by group, on the profile's live record. */
export function ProfileEditor({ p }: { p: Profile }) {
  const x = useText();
  const show = useValueText();
  const layerName = useLayerName(p);
  const makeDefault = useMakeDefault(p.actions);
  const layer = useLiveLayer(p.ref, p.revision, (p.spec.choices ?? {}) as Draft);
  const names = layer.plan?.names.find((n) => n.output === "media")?.segments;
  const beneath = beneathFrom(layer.answer, layer.plan?.choices, "profile", layerName);
  // A profile that makes one kind shows only the choices that can act on it
  // (`uses`, the core's rule); the values it holds for the others are kept,
  // named under the choices, and shown on request. Everything, Ask and a
  // profile with no kind of its own show every choice; so does a window whose
  // core serves no rule, and one still waiting for it.
  const kindUses = useKindUses();
  const shipped = beneath._tag === "waiting" ? undefined : beneath.below["kind"];
  const kind = layer.values.kind ?? (shipped?.source === "built_in" ? shipped.value : undefined);
  const used = typeof kind === "string" ? kindUses?.get(kind) : undefined;
  const [revealed, setRevealed] = useState(false);
  const unused: ReadonlyArray<Key> =
    used === undefined
      ? []
      : choiceGroups.flatMap((g) => g.rows.map((r) => r.key)).filter((k) => !used.has(k));
  const kept = unused.filter((k) => layer.values[k] !== undefined && layer.values[k] !== "inherit");
  const skip = revealed || used === undefined ? undefined : new Set<Key>(unused);
  // Everything holds every choice, so each says which kinds of download it acts on.
  const notes: { [K in Key]?: string } = {};
  if (kind === "as_served" && kindUses !== undefined)
    for (const g of choiceGroups)
      for (const r of g.rows) {
        const acts = [...kindUses].filter(([, keys]) => keys.has(r.key)).map(([k]) => k);
        if (acts.length > 0 && acts.length < kindUses.size) {
          // Video without sound is a video that lacks a part: it adds no line of its own.
          const named = acts.includes("video") ? acts.filter((k) => k !== "picture") : acts;
          notes[r.key] = x.t("choices.appliesTo", {
            kinds: new Intl.ListFormat(x.lang, { type: "disjunction" }).format(
              named.map((k) => show("kind", k)),
            ),
          });
        }
      }
  const common = {
    notes,
    values: layer.values,
    beneath,
    name: names,
    onChange: layer.onChange,
    makeDefault,
    givesWay: p.builtIn !== undefined,
    here: "profile" as const,
    ...(skip ? { skip } : {}),
  };
  return (
    <>
      <ChoiceEditor {...common} only={everyday} />
      {kept.length ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>
            {kept.length > 3
              ? x.t("choices.keptMany", { count: kept.length })
              : x.t("choices.kept", {
                  names: new Intl.ListFormat(x.lang).format(
                    kept.map((k) => x.t(codeKey("value", `ChoiceKey.${k}`), { defaultValue: k })),
                  ),
                  count: kept.length,
                })}
          </span>
          <Button
            variant="link"
            size="xs"
            className="px-0"
            aria-expanded={revealed}
            onClick={() => setRevealed(!revealed)}
          >
            {x.t(revealed ? "choices.keptHide" : "choices.keptShow")}
          </Button>
        </p>
      ) : null}
      <ChoiceEditor {...common} rest={everyday} folded="kept" />
    </>
  );
}

/**
 * The edit pane for `target`, in the side pane beside the screen the user is
 * on. `onClose` hears Done and Escape, which return to the pane it took
 * the place of; Open in Profiles goes on to the profile's page and takes
 * `onLeave`, which closes the pane for good. Keep `target`'s identity
 * between renders: a new one is a new editor.
 */
export function EditPane({
  target,
  at,
  onClose,
  onLeave,
}: {
  target: EditTarget;
  /** The choice to open at, as a source line names it. */
  at?: string | undefined;
  onClose: () => void;
  onLeave: () => void;
}) {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const defaults = target === "defaults";
  const profile = defaults ? undefined : s.profiles.find((q) => q.ref.key === target.profile);
  // Focus comes into the pane as it opens, and again where a source line switches what it edits.
  const title = useRef<HTMLElement>(null);
  useEffect(() => title.current?.focus(), [defaults ? "defaults" : profile?.ref.key]);
  return (
    <Pane
      title={defaults ? x.t("settings.defaults") : profile ? profileName(x.t, profile) : ""}
      closeLabel={x.t("profiles.closeEdit")}
      onClose={onClose}
      focusRef={title}
      actions={
        <SplitButton
          label={x.t("common.done")}
          onClick={onClose}
          moreLabel={x.t("profiles.editMore")}
          more={
            profile && !defaults
              ? [
                  {
                    key: "profiles",
                    label: x.t("switcher.openInProfiles"),
                    onClick: () => {
                      onLeave();
                      go("profiles", { profile: profile.ref.key });
                    },
                  },
                ]
              : []
          }
        />
      }
    >
      {/* The key gives a switch to another layer a fresh scroll, at the top. */}
      <div key={defaults ? "defaults" : profile?.ref.key} className="flex flex-col gap-3 p-3">
        <p className="text-sm text-muted-foreground">
          {defaults ? x.t("settings.defaultsHint") : x.t("profiles.editHint")}
        </p>
        <EditAtCtx.Provider value={at}>
          {defaults ? (
            <DefaultsEditors />
          ) : profile ? (
            <ProfileEditor key={profile.ref.key} p={profile} />
          ) : null}
        </EditAtCtx.Provider>
      </div>
    </Pane>
  );
}
