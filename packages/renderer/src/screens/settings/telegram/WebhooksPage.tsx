// Settings' Webhooks page: the web address of the person's that the core calls
// as downloads end or come to need them, and for which of these.
import { useState } from "react";
import { ChevronRight, Webhook as WebhookIcon } from "lucide-react";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStoreNow, useWebhook, type Webhook } from "@/store";
import { useEdit } from "@/view/edit";
import { type Unsaved, unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { notTaken } from "../ai/standing";

const when = ["done", "failed", "needsYou"] as const;
// What a call carries, as webhook.ts sends it.
const EXAMPLE = `{
  "id": "call_7f3k9q2m",
  "event": "done",
  "title": "How glass is made",
  "link": "https://www.youtube.com/watch?v=…",
  "site": "YouTube",
  "files": [
    { "path": "/Users/sam/Movies/How glass is made.mp4", "bytes": 222298112 }
  ],
  "at": "2027-01-01T14:05:00Z"
}`;

function Address({ hook }: { hook: Webhook }) {
  const x = useText();
  const now = useStoreNow();
  const saved = hook.address ?? "";
  const [typed, setTyped] = useState<string>(); // none: the saved one stands there
  const [why, setWhy] = useState<Unsaved>();
  const [busy, setBusy] = useState(false);
  const shown = typed ?? saved;
  const write = async (patch: object) => {
    if (busy) return;
    setBusy(true);
    setWhy(undefined);
    const no = await unsaved(now().edit([{ ref: hook.ref, patch } as never]));
    setWhy(no);
    if (no === undefined) setTyped(undefined);
    setBusy(false);
  };
  const { last } = hook;
  // Another device than the core's own computer isn't offered to change it.
  const elsewhere = hook.hasAddress && !hook.actions.some((a) => a.code === "remove_webhook");
  const went = !hook.hasAddress
    ? x.t("settings.webhooks.none")
    : last === undefined
      ? x.t("settings.webhooks.saved")
      : x.t(`settings.webhooks.last.${last.outcome}`, {
          when: x.relative(last.at),
          status: last.status ?? "none",
        });
  return (
    <Row
      label={x.t("settings.webhooks.address")}
      icon={<WebhookIcon aria-hidden />}
      also={x.t("settings.also.webhooks")}
      hint={
        <>
          <span
            role="status"
            className={cn(
              last !== undefined && last.outcome !== "taken" && "text-destructive",
              last?.outcome === "taken" && "text-success",
            )}
          >
            {went}
          </span>
          {hook.waiting > 0 ? (
            <span className="block">
              {x.t("settings.webhooks.waiting", { count: hook.waiting })}
            </span>
          ) : null}
          {hook.unencrypted === true ? (
            <span className="block text-warning">{x.t("settings.webhooks.unencrypted")}</span>
          ) : null}
        </>
      }
    >
      <form
        className="flex w-full flex-col gap-1 ps-8"
        onSubmit={(e) => {
          e.preventDefault();
          if (shown.trim() !== "" && shown !== saved) void write({ address: shown.trim() });
        }}
      >
        <span className="flex flex-wrap gap-2">
          <Input
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            className="min-w-40 flex-1"
            value={shown}
            readOnly={elsewhere}
            placeholder="https://…"
            aria-label={x.t("settings.webhooks.address")}
            aria-invalid={why !== undefined || undefined}
            onChange={(e) => {
              setTyped(e.target.value);
              setWhy(undefined);
            }}
          />
          {elsewhere ? null : hook.hasAddress && shown === saved ? (
            <>
              <Button
                variant="outline"
                focusableWhenDisabled
                disabled={busy}
                onClick={() => void write({ test: true })}
              >
                {busy ? <Spinner /> : null}
                {x.t("settings.webhooks.test")}
              </Button>
              <Button
                variant="outline"
                focusableWhenDisabled
                disabled={busy}
                onClick={() => void write({ address: null })}
              >
                {x.t("settings.webhooks.remove")}
              </Button>
            </>
          ) : (
            <Button type="submit" focusableWhenDisabled disabled={busy || shown.trim() === ""}>
              {x.t("settings.webhooks.save")}
            </Button>
          )}
        </span>
        {elsewhere ? (
          <span className="text-xs text-muted-foreground">{x.t("settings.webhooks.there")}</span>
        ) : why === undefined ? null : notTaken(why) ? (
          <span role="alert" className="text-xs text-destructive">
            {x.t("settings.webhooks.notOne")}
          </span>
        ) : (
          <UnsavedLine why={why} />
        )}
      </form>
    </Row>
  );
}

export function WebhooksPage() {
  const x = useText();
  const edit = useEdit();
  const hook = useWebhook();
  if (hook === undefined || hook === null) return null;
  return (
    <>
      <Group title={x.t("settings.webhooks.title")} hint={x.t("settings.webhooks.hint")}>
        <Address hook={hook} />
      </Group>
      {hook.hasAddress ? (
        <Group title={x.t("settings.webhooks.when")}>
          {when.map((k) => {
            const label = x.t(`settings.webhooks.${k}`);
            return (
              <Row
                key={k}
                label={label}
                hint={k === "needsYou" ? x.t("settings.webhooks.needsYouHint") : undefined}
              >
                <Switch
                  aria-label={label}
                  checked={hook[k]}
                  onCheckedChange={(on) =>
                    void edit([{ ref: hook.ref, patch: { [k]: on } } as never])
                  }
                />
              </Row>
            );
          })}
        </Group>
      ) : null}
      <Collapsible>
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="group/sends" />}>
          <ChevronRight
            aria-hidden
            className="group-aria-expanded/sends:rotate-90 rtl:-scale-x-100"
          />
          {x.t("settings.webhooks.sends")}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre
            dir="ltr"
            className="mt-2 rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap"
          >
            {EXAMPLE}
          </pre>
          <p className="mt-2 px-1 text-xs text-muted-foreground">
            {x.t("settings.webhooks.events")}
          </p>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
