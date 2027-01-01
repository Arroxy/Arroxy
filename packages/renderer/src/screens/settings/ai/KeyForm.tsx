// The field for a key: it hides what is typed, and forgets it as it is sent,
// so a key is in the window no longer than that.
import { useId, useState } from "react";
import { codeKey } from "@arroxy/client/text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import type { Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { notTaken } from "./standing";

export function KeyForm({
  name,
  save,
  cancel,
  focused = false,
  anywhere = true,
  unencrypted = false,
}: {
  /** Whose key it is. */
  name: string;
  save: (key: string) => Promise<Unsaved | undefined>;
  cancel?: (() => void) | undefined;
  /** Whether it takes the focus as it comes. */
  focused?: boolean;
  /** Whether its service takes a key wherever it is: one at an address of the person's may be where none may go. */
  anywhere?: boolean;
  /** Whether the key would go there unencrypted, as the service's record says, which the person then reads first. */
  unencrypted?: boolean;
}) {
  const x = useText();
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState(false);
  const [why, setWhy] = useState<Unsaved>();
  const risk = useId();
  const send = async () => {
    const key = typed.trim();
    if (key === "" || saving) return;
    setTyped("");
    setSaving(true);
    setWhy(undefined);
    setWhy(await save(key));
    setSaving(false);
  };
  return (
    <form
      className="flex w-full max-w-md flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || cancel === undefined) return;
        e.stopPropagation();
        cancel();
      }}
    >
      <span className="flex flex-wrap gap-2">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus={focused}
          className="min-w-40 flex-1"
          value={typed}
          placeholder={x.t("settings.ai.key.paste")}
          aria-label={x.t("settings.ai.key.field", { name })}
          aria-invalid={why !== undefined || undefined}
          aria-describedby={unencrypted ? risk : undefined}
          onChange={(e) => {
            setTyped(e.target.value);
            setWhy(undefined);
          }}
        />
        <Button type="submit" focusableWhenDisabled disabled={saving || typed.trim() === ""}>
          {saving ? <Spinner /> : null}
          {x.t("settings.ai.key.connect")}
        </Button>
        {cancel ? (
          <Button variant="ghost" onClick={cancel}>
            {x.t("common.cancel")}
          </Button>
        ) : null}
      </span>
      {unencrypted ? (
        <span id={risk} className="text-xs text-muted-foreground">
          {x.t(codeKey("ai_key", "unencrypted"))}
        </span>
      ) : null}
      {why === undefined ? null : notTaken(why) ? (
        <span role="alert" className="text-xs text-destructive">
          {x.t(anywhere ? "settings.ai.key.notOne" : "settings.ai.key.notHere")}
        </span>
      ) : (
        <UnsavedLine why={why} />
      )}
    </form>
  );
}
