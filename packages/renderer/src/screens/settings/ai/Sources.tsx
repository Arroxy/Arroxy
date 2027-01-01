// Settings' AIs: the services that answer for the person, by an account, a key
// or an app of theirs, one list with the open one whole beside it; and which of
// their models does what.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Languages, Plus, RefreshCw, Sparkles, SpellCheck } from "lucide-react";
import { hideWhenEmpty, useFind, useFound } from "@/components/find";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type AiService, useAiServices } from "@/store";
import { ComingHere } from "@/screens/coming/ComingHere";
import { SettingRow } from "../SettingsScreen";
import { AddService } from "./AddService";
import { ServiceMark } from "./marks";
import { ModelField, type Picked } from "./ModelPicker";
import { Service } from "./Service";
import { useServiceWrite, useStanding } from "./standing";

const groups = ["agent", "computer", "key"] as const;
/** Where it is listed: an app at another computer's address is a server the person added. */
const groupOf = (s: AiService): (typeof groups)[number] =>
  s.kind === "agent" ? "agent" : s.kind === "computer" && !s.elsewhere ? "computer" : "key";

export function AiSources() {
  const x = useText();
  return (
    <>
      <Services />
      <div className={hideWhenEmpty}>
        <Group title={x.t("settings.ai.which")}>
          <SettingRow
            k="answers_model"
            label={x.t("settings.ai.main")}
            hint={x.t("settings.ai.mainHint")}
            icon={<Sparkles aria-hidden />}
            control={(set, value, disabled) => (
              <ModelField
                name={x.t("settings.ai.main")}
                value={value as Picked | undefined}
                set={(v) => void set(v)}
                disabled={disabled}
              />
            )}
          />
          <Row
            label={x.t("settings.ai.mistakes")}
            hint={x.t("settings.ai.mistakesHint")}
            icon={<SpellCheck aria-hidden />}
          >
            <ComingHere id="findMistakes">
              <Button size="sm" variant="outline" className="w-56 justify-between">
                <span className="truncate text-muted-foreground">
                  {x.t("settings.ai.sameAsMain")}
                </span>
                <ChevronDown aria-hidden />
              </Button>
            </ComingHere>
          </Row>
          <SettingRow
            k="translator"
            label={x.t("settings.ai.translating")}
            hint={x.t("settings.ai.translatingHint")}
            icon={<Languages aria-hidden />}
            control={(set, value, disabled) => (
              <ModelField
                own
                name={x.t("settings.ai.translating")}
                value={(value as Picked | undefined) ?? "computer"}
                set={(v) => void set(v)}
                disabled={disabled}
              />
            )}
          />
        </Group>
      </div>
    </>
  );
}

const dot = (s: AiService) =>
  s.state === "ready"
    ? "bg-success"
    : s.state === "signing_in"
      ? "bg-primary"
      : s.state === "trouble" && s.trouble !== "missing"
        ? "bg-warning"
        : "bg-muted-foreground/40";

function Services() {
  const x = useText();
  const all = useAiServices();
  const standing = useStanding();
  const { tell } = useServiceWrite();
  const [picked, setPicked] = useState<string>();
  const [adding, setAdding] = useState(false);
  const title = x.t("settings.ai.services");
  const found = useFound(title, { also: x.t("settings.also.aiServices") });
  // A company shows once it has a key; until then Add a service offers it.
  const shown = (all ?? []).filter((s) => s.kind !== "key" || s.hasKey);
  // The first that can answer opens by itself, and stays open as others come to.
  const ready = shown.find((s) => s.state === "ready")?.ref.id;
  useEffect(() => {
    if (ready !== undefined) setPicked((p) => p ?? ready);
  }, [ready]);
  // One a search in Settings names is what was looked for.
  const q = useFind().toLowerCase();
  const named = q === "" ? undefined : shown.find((s) => s.message.toLowerCase().includes(q));
  const at = named ?? shown.find((s) => s.ref.id === picked) ?? shown[0];
  // So is one the person has begun to use.
  const stay = () => setPicked((p) => p ?? at?.ref.id);
  // In little room the list is a strip, which keeps the open one in sight.
  const nav = useRef<HTMLElement>(null);
  const left = useRef(false); // the open one was taken off, and the focus is to go to the next
  const came = useRef<string | undefined>(undefined); // one just added, which gets the focus once it is here
  const open = () => nav.current?.querySelector<HTMLElement>("[aria-current]");
  useEffect(() => {
    const el = open();
    if (nav.current && el) nav.current.scrollLeft = el.offsetLeft - nav.current.offsetLeft - 40;
    if (left.current || (came.current !== undefined && came.current === at?.ref.id)) {
      el?.focus();
      came.current = undefined;
    }
    left.current = false;
  }, [at?.ref.id]);
  if (all === undefined) return null;
  const on = shown.filter((s) => s.state !== "off" && s.state !== "signing_in");
  const looking = on.some((s) => s.state === "checking");
  const checked = on.flatMap((s) => (s.checked === undefined ? [] : [s.checked])).sort()[0];
  return (
    <section data-found={title} {...found} className="@container/ai">
      <div className="flex flex-wrap items-end gap-2 px-1">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{x.t("settings.ai.servicesHint")}</p>
        </div>
        <span role="status" className="pb-1.5 text-xs text-muted-foreground">
          {looking
            ? x.t("settings.ai.standing.checking")
            : checked === undefined
              ? null
              : x.t("settings.ai.checked", { when: x.relative(checked) })}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={x.t("settings.ai.checkAll")}
          title={x.t("settings.ai.checkAll")}
          focusableWhenDisabled
          disabled={looking || on.length === 0}
          onClick={() => void tell(on, { check: true })}
        >
          <RefreshCw aria-hidden className={cn(looking && "motion-safe:animate-spin")} />
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {x.t("settings.ai.add")}
        </Button>
      </div>
      <div className="mt-3 overflow-hidden rounded-lg border @xl/ai:grid @xl/ai:h-[33rem] @xl/ai:grid-cols-[14rem_minmax(0,1fr)]">
        <nav
          ref={nav}
          aria-label={title}
          className="flex gap-0.5 overflow-x-auto border-b p-1.5 @xl/ai:flex-col @xl/ai:overflow-x-hidden @xl/ai:overflow-y-auto @xl/ai:border-e @xl/ai:border-b-0"
        >
          {groups.map((group) => {
            const list = shown.filter((s) => groupOf(s) === group);
            const name = x.t(`settings.ai.group.${group}`);
            return list.length === 0 ? null : (
              <div key={group} role="group" aria-label={name} className="contents">
                <p
                  aria-hidden
                  className="hidden px-2 pt-2.5 pb-1 text-xs text-muted-foreground first:pt-1 @xl/ai:block"
                >
                  {name}
                </p>
                {list.map((s) => (
                  <Button
                    key={s.ref.id}
                    size="block"
                    variant="ghost"
                    data-id={s.ref.id}
                    aria-current={s === at || undefined}
                    className="shrink-0 gap-2.5 rounded-md px-2 py-1.5 aria-[current]:bg-muted"
                    onClick={() => setPicked(s.ref.id)}
                  >
                    <ServiceMark
                      s={s}
                      className={cn("size-4.5", s.state === "off" && "opacity-50")}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate text-sm font-medium",
                          s.state === "off" && "text-muted-foreground",
                        )}
                      >
                        {s.message}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot(s))} />
                        <span className="truncate">{standing(s)}</span>
                      </span>
                    </span>
                  </Button>
                ))}
              </div>
            );
          })}
        </nav>
        <div
          className="min-w-0 @xl/ai:overflow-y-auto"
          onPointerDownCapture={stay}
          onFocusCapture={stay}
        >
          {at ? (
            <Service
              key={at.ref.id}
              s={at}
              added={(id) => {
                came.current = id;
                setPicked(id);
              }}
              removed={() => {
                // The list may hear of it before or after the answer.
                if (open()?.dataset["id"] === at.ref.id) left.current = true;
                else open()?.focus();
              }}
            />
          ) : null}
        </div>
      </div>
      {adding ? (
        <AddService
          companies={all.filter((s) => s.kind === "key" && !s.hasKey)}
          close={() => setAdding(false)}
          added={(id) => {
            setAdding(false);
            setPicked(id);
          }}
        />
      ) : null}
    </section>
  );
}
