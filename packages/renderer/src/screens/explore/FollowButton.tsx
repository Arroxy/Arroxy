// Follow channel or Unfollow channel on a page of the Arroxy view.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type Action, type SitePage, useStore } from "@/store";
import { useText } from "@/i18n";
import { unsavedIn, unsavedToast } from "@/view/refused";

/**
 * Follow channel or Unfollow channel, as the page's own record offers it, for
 * a channel's page or the channel a video's page names; the page is read
 * again after.
 */
export function FollowButton({
  page,
  reload,
  quiet = false,
}: {
  page: SitePage;
  reload: () => void;
  /** Outlined either way, where another button is the area's main one. */
  quiet?: boolean;
}) {
  const s = useStore();
  const x = useText();
  const [busy, setBusy] = useState(false);
  const a = page.actions.find((o) => o.code === "follow_channel" || o.code === "unfollow_channel");
  if (a === undefined) return null;
  // Never disabled while it works: a disabled button drops the keyboard's focus.
  const send = async (act: Action) => {
    if (busy) return;
    setBusy(true);
    try {
      const no = unsavedIn(await s.send(act));
      if (no) s.toast(unsavedToast(no));
      reload();
    } catch {
      s.toast({ key: "explore.view.notFollowed" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      size="sm"
      variant={a.code === "follow_channel" && !quiet ? "default" : "outline"}
      aria-busy={busy}
      onClick={() => void send(a)}
    >
      {x.action(a)}
    </Button>
  );
}
