import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useGo } from "@/view/nav";
import type { OldSignIns } from "./oldData";

/** A button for each site whose old sign-in no longer works: to its row in Sites, which signs in. */
export function SignInAgain({ signIns }: { signIns: OldSignIns | undefined }) {
  const x = useText();
  const go = useGo();
  const again = (signIns?.sites ?? []).filter((s) => s.state === "again");
  if (again.length === 0) return null;
  return (
    <>
      {again.map(({ site }) => (
        <Button key={site} size="xs" variant="outline" onClick={() => go("signIns", { site })}>
          {x.t("oldData.signInTo", { site: x.name.site(site) })}
        </Button>
      ))}
    </>
  );
}
