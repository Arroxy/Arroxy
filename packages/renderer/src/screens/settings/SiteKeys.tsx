// Settings' own keys for the sites whose downloader shares one among everyone
// who uses it, as the core lists them (`site_key.<site>`), in the tools'
// group, beside the user's own files. A key is a secret: the row shows only
// whether one is set, takes a new one in a masked field and never reads one
// back, so the field keeps what was typed until the core has saved it.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStore } from "@/store";
import { useText } from "@/i18n";
import { SettingRow } from "./SettingsScreen";

const prefix = "site_key.";

export function SiteKeys() {
  const s = useStore();
  const keys = s.settings.filter((r) => r.ref.key.startsWith(prefix));
  return keys.map((r) => (
    <SettingRow
      key={r.ref.key}
      k={r.ref.key}
      control={(set, _value, disabled) => <KeyField k={r.ref.key} set={set} disabled={disabled} />}
    />
  ));
}

function KeyField({
  k,
  set,
  disabled,
}: {
  k: string;
  set: (v: unknown) => Promise<boolean>;
  disabled: boolean;
}) {
  const s = useStore();
  const x = useText();
  const [typed, setTyped] = useState("");
  const isSet = s.settings.find((r) => r.ref.key === k)?.userSet === true;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {isSet ? (
        <span className="text-sm text-muted-foreground">{x.t("settings.siteKeySet")}</span>
      ) : null}
      <Input
        type="password"
        autoComplete="off"
        spellCheck={false}
        className="w-56"
        value={typed}
        disabled={disabled}
        aria-label={x.t("settings.siteKeyField")}
        placeholder={x.t("settings.siteKeyField")}
        onChange={(e) => setTyped(e.target.value)}
      />
      <Button
        size="xs"
        variant="outline"
        disabled={disabled || typed.trim() === ""}
        onClick={() => {
          const key = typed.trim();
          void set(key).then(
            (saved) => saved && setTyped((now) => (now.trim() === key ? "" : now)),
          );
        }}
      >
        {x.t(isSet ? "settings.siteKeyReplace" : "settings.siteKeySave")}
      </Button>
    </span>
  );
}
