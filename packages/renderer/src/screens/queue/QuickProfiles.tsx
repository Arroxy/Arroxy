// The add bar's profile row (DESIGN.md, Components, "The profile has a row of
// its own"): this device's own profile, then those the person pinned, side by
// side, the one in force lit, and the arrow that opens the picker with every
// other.  A press picks for the links at hand, as the picker does.
import { Layers } from "lucide-react";
import type { ReactNode } from "react";
import { Hinted } from "@/components/hint";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { profileIcon } from "@/screens/profiles/ProfileSwitcher";
import { useStore } from "@/store";
import { activeProfileOf, builtInLine, profileName } from "@/view/profile";
import { placesOf } from "@/view/quickProfiles";
import { tipControl } from "@/view/tipControl";

/** The place of links that get different profiles: no profile's key, which holds no space. */
const PER_LINK = "per link";

/**
 * `now`: the profile the links get, undefined where they get different ones;
 * `site`: it is their site's.  `onPick` hears a place pressed, undefined for
 * the lit one pressed again, which goes back to what the links had.  `menu`:
 * the arrow and its picker; or, with no `usual`, the one tile that stands here
 * with no quick profile, in the same frame, so its picker outlives the change.
 */
export function QuickProfiles({
  usual,
  pinned,
  now,
  site,
  onPick,
  menu,
}: {
  usual: string | undefined;
  pinned: ReadonlyArray<string>;
  now: string | undefined;
  site: boolean;
  onPick: (profile: string | undefined) => void;
  menu: ReactNode;
}) {
  const x = useText();
  const { profiles } = useStore();
  const lit = now ?? PER_LINK;
  return (
    <div
      className={cn(
        "flex h-12 min-h-[calc(2lh+0.5rem)] w-full min-w-0 text-sm",
        usual !== undefined && ["rounded-md border", site ? "border-site" : "border-field"],
      )}
    >
      {usual === undefined ? null : (
        <ToggleGroup
          aria-label={x.t("pastePane.profile")}
          spacing={0}
          className="h-full min-w-0 flex-1"
          value={[lit]}
          onValueChange={(v) => onPick(v[0] as string | undefined)}
        >
          {placesOf(usual, pinned, lit).map((key, place) => {
            const p = activeProfileOf(profiles, key);
            if (p === undefined && key !== PER_LINK) return null;
            const Icon = p ? profileIcon(p) : Layers;
            const name = p ? profileName(x.t, p) : x.t("add.site.perSite");
            const makes = p && builtInLine(x.t, p);
            return (
              <Hinted
                // By its place, so the focus stays there as another profile takes it.
                key={place}
                hint={makes === undefined ? name : x.t("add.line.other", { name, value: makes })}
                side="bottom"
                render={
                  <ToggleGroupItem
                    {...(p?.builtIn === "audio" ? tipControl("sound") : {})}
                    value={key}
                    data-names
                    className={cn(
                      "h-full min-w-0 flex-1 shrink basis-0 justify-start gap-2.5 rounded-none border-e border-border px-3! text-start leading-tight whitespace-normal first:rounded-s-[7px]! aria-pressed:inset-ring-2 @max-lg/paste:px-1.5! @max-lg/paste:text-xs",
                      key === lit
                        ? site &&
                            "aria-pressed:bg-site/10 aria-pressed:text-site aria-pressed:inset-ring-site"
                        : "font-normal",
                    )}
                  />
                }
              >
                <Icon
                  aria-hidden
                  className={cn("@max-2xl/paste:hidden", key !== lit && "text-muted-foreground")}
                />
                <bdi className="line-clamp-2 min-w-0 wrap-anywhere">{name}</bdi>
              </Hinted>
            );
          })}
        </ToggleGroup>
      )}
      {menu}
    </div>
  );
}
