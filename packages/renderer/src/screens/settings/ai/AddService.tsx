// Add a service: a company the person has a key for, or any server at an
// address of theirs. The programs and apps Arroxy knows are on the page always.
import { useId, useState } from "react";
import { codeKey } from "@arroxy/client/text";
import { Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type AiService, useStoreNow } from "@/store";
import { type Unsaved, unsavedBy, unsavedIn } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { KeyForm } from "./KeyForm";
import { ServiceMark } from "./marks";
import { keyPages, notTaken, useServiceWrite } from "./standing";

export function AddService({
  companies,
  close,
  added,
}: {
  /** Those with no key yet. */
  companies: ReadonlyArray<AiService>;
  close: () => void;
  /** Hears the id of what was added. */
  added: (id: string) => void;
}) {
  const x = useText();
  const { write } = useServiceWrite();
  const [pick, setPick] = useState<AiService | "address">();
  const card =
    "h-full w-full min-h-20 flex-col items-start justify-between rounded-lg border bg-background p-3 text-sm";
  const page = typeof pick === "object" ? keyPages[pick.ref.id] : undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {typeof pick === "object" ? <ServiceMark s={pick} className="size-5" /> : null}
            {pick === undefined
              ? x.t("settings.ai.add")
              : pick === "address"
                ? x.t("settings.ai.ownAddress")
                : pick.message}
          </DialogTitle>
          <DialogDescription>
            {pick === undefined ? (
              x.t("settings.ai.addHint")
            ) : pick === "address" ? (
              x.t("settings.ai.ownAddressHint")
            ) : (
              <>
                {x.t("settings.ai.youPay", { name: pick.message })}{" "}
                {page ? (
                  <a
                    href={page}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-sm text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {x.t("settings.ai.key.get", { name: pick.message })}
                  </a>
                ) : null}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {pick === undefined ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {companies.map((c) => (
              <li key={c.ref.id}>
                <Button size="block" variant="outline" className={card} onClick={() => setPick(c)}>
                  <ServiceMark s={c} className="size-5" />
                  {c.message}
                </Button>
              </li>
            ))}
            <li>
              <Button
                size="block"
                variant="outline"
                className={card}
                onClick={() => setPick("address")}
              >
                <Server aria-hidden className="size-5" />
                {x.t("settings.ai.ownAddress")}
              </Button>
            </li>
          </ul>
        ) : pick === "address" ? (
          <AddressForm added={added} />
        ) : (
          <KeyForm
            focused
            name={pick.message}
            save={async (key) => {
              const no = await write([pick], { on: true, key });
              if (no === undefined) added(pick.ref.id);
              return no;
            }}
          />
        )}
        {pick === undefined ? null : (
          <Button
            size="sm"
            variant="ghost"
            className="justify-self-start"
            onClick={() => setPick(undefined)}
          >
            {x.t("settings.ai.back")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Any server that speaks as OpenAI's does: its address, and what it may have. */
function AddressForm({ added }: { added: (id: string) => void }) {
  const x = useText();
  const now = useStoreNow();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [no, setNo] = useState<Unsaved & { readonly withKey?: boolean }>();
  const risk = useId();
  const save = async () => {
    const typed = key.trim();
    const patch = {
      address: address.trim(),
      ...(name.trim() === "" ? {} : { name: name.trim() }),
      ...(typed === "" ? {} : { key: typed }),
    };
    setKey(""); // it is in the window no longer than this
    setSaving(true);
    setNo(undefined);
    try {
      const r = await now().edit([{ ref: { _tag: "ai_service" }, patch } as never]);
      const id = (r.results[0]?.created as { readonly id?: string } | undefined)?.id;
      if (id !== undefined) return added(id);
      const why = unsavedIn(r);
      setNo(why && { ...why, withKey: typed !== "" });
    } catch (e) {
      setNo(unsavedBy(e));
    }
    setSaving(false);
  };
  const field = "flex-col items-stretch gap-1.5";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (address.trim() !== "" && !saving) void save();
      }}
    >
      <Label className={field}>
        {x.t("settings.ai.address")}
        <Input
          autoFocus
          dir="ltr"
          spellCheck={false}
          placeholder="http://localhost:8080/v1"
          value={address}
          aria-invalid={(notTaken(no) && no?.withKey !== true) || undefined}
          onChange={(e) => {
            setAddress(e.target.value);
            setNo(undefined);
          }}
        />
      </Label>
      <Label className={field}>
        {x.t("settings.ai.nameIfAny")}
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Label>
      <Label className={field}>
        {x.t("settings.ai.keyIfAny")}
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          aria-describedby={risk}
          onChange={(e) => setKey(e.target.value)}
        />
      </Label>
      <p id={risk} className="-mt-1.5 text-xs text-muted-foreground">
        {x.t(codeKey("ai_key", "if_unencrypted"))}
      </p>
      {no === undefined ? null : notTaken(no) ? (
        <p role="alert" className="text-xs text-destructive">
          {x.t(no.withKey ? "settings.ai.notAddressOrKey" : "settings.ai.notAddress")}
        </p>
      ) : (
        <UnsavedLine why={no} />
      )}
      <Button
        type="submit"
        className="self-end"
        focusableWhenDisabled
        disabled={saving || address.trim() === ""}
      >
        {saving ? <Spinner /> : null}
        {x.t("settings.ai.addIt")}
      </Button>
    </form>
  );
}
