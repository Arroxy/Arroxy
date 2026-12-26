// Editing a profile or your defaults is the side pane beside the screen the
// user is on, with Done, which returns there, and for a profile Open in
// Profiles. It holds the choice editor on the layer's live record, as Profiles
// does, so a change is an `edit` the moment it is made.
import { useEffect, useRef } from "react";
import { Pane, SplitButton } from "@/components/pane";
import { type Profile, useKindUses, useStore } from "@/store";
import { useText } from "@/i18n";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { useLayerName, useValueText } from "@/screens/choices/words";
import { type Draft } from "@/view/choices";
import { beneathFrom, choiceGroups, type Key } from "@/view/choices";
import { useMakeDefault } from "@/view/makeDefault";
import { useLiveLayer } from "@/view/layer";
import { useGo } from "@/view/nav";
import { profileName, profileNameOf } from "@/view/profile";
import { EditAtCtx, type EditTarget } from "@/view/editLayer";

/** The user's defaults as a choices editor reads and writes them, on their live record. */
export function useDefaultsLayer() {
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
              names: x.lists().format(many ? others.slice(0, 2) : others),
            }),
        ]
          .filter(Boolean)
          .join(" · "),
      ];
    }),
  );
  return {
    notes,
    values: layer.values,
    beneath: beneathFrom(layer.answer, layer.plan?.choices, "defaults", layerName),
    onChange: layer.onChange,
    here: "defaults" as const,
  };
}

/** The user's defaults in the choices editor; Settings shows them on its pages (settings/Defaults.tsx). */
export function DefaultsEditor() {
  return <ChoiceEditor {...useDefaultsLayer()} />;
}

/** A profile's choices in the choices editor, on the profile's live record. */
export function ProfileEditor({ p }: { p: Profile }) {
  const x = useText();
  const show = useValueText();
  const layerName = useLayerName(p);
  const makeDefault = useMakeDefault(p.actions);
  const layer = useLiveLayer(p.ref, p.revision, (p.spec.choices ?? {}) as Draft);
  const names = layer.plan?.names.find((n) => n.output === "media")?.segments;
  const beneath = beneathFrom(layer.answer, layer.plan?.choices, "profile", layerName);
  const kindUses = useKindUses();
  const shipped = beneath._tag === "waiting" ? undefined : beneath.below["kind"];
  const kind = layer.values.kind ?? (shipped?.source === "built_in" ? shipped.value : undefined);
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
            kinds: x.lists({ type: "disjunction" }).format(named.map((k) => show("kind", k))),
          });
        }
      }
  return (
    <ChoiceEditor
      notes={notes}
      values={layer.values}
      beneath={beneath}
      name={names}
      onChange={layer.onChange}
      makeDefault={makeDefault}
      givesWay={p.builtIn !== undefined}
      here="profile"
    />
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
  /** The choice to open at, as the row that led here names it. */
  at?: string | undefined;
  onClose: () => void;
  onLeave: () => void;
}) {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const defaults = target === "defaults";
  const profile = defaults ? undefined : s.profiles.find((q) => q.ref.key === target.profile);
  // Focus comes into the pane as it opens, and again where a row switches what it edits.
  const title = useRef<HTMLElement>(null);
  const edits = defaults ? "defaults" : profile?.ref.key;
  useEffect(() => title.current?.focus(), [edits]);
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
            <DefaultsEditor />
          ) : profile ? (
            <ProfileEditor key={profile.ref.key} p={profile} />
          ) : null}
        </EditAtCtx.Provider>
      </div>
    </Pane>
  );
}
