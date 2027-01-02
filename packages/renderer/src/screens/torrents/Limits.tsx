// What holds for one torrent alone, in place of what Settings has for all.
import { type ReactNode, useId, useState } from "react";
import { SpeedField } from "@/components/speed-field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import type { Torrent } from "@/store";
import type { Unsaved } from "@/view/refused";
import type { Sharing } from "@/view/torrents";
import { type Way, wayText } from "./acts";
import { useEndsAsk } from "./ends";
import { NumberField, useGoals } from "./NumberField";
import { backOf, kindOfSharing, kindsOfSharing, OneOf, ruleOfKind } from "./parts";

export function Limits({
  t,
  usual,
  put,
}: {
  t: Torrent;
  usual: Sharing;
  put: (patch: Record<string, unknown>) => Promise<Unsaved | undefined>;
}) {
  const x = useText();
  const own = t.spec.sharing as Sharing | undefined;
  const back = own?._tag === "share_back" ? own : undefined;
  const ends = useEndsAsk();
  // Where the person took a number back, its field shows the one that holds again.
  const [backs, setBacks] = useState(0);
  const share = async (sharing: Sharing | null) => {
    const done = await ends.inTurn([{ ref: t.ref, patch: { sharing } }], () => put({ sharing }));
    if (done === false) setBacks((n) => n + 1);
    return done;
  };
  const goal = useGoals(back, share);
  const turns = (key: Way) => (
    <Label row key={key} className="min-h-9 justify-between gap-3 py-1">
      <span className="flex min-w-0 flex-col">
        {x.t(wayText[key])}
        <span className="text-xs text-muted-foreground">{x.t(`${wayText[key]}Hint`)}</span>
      </span>
      <Switch
        checked={t.spec[key] === true}
        onCheckedChange={(to) => void put({ [key]: to ? true : null })}
      />
    </Label>
  );
  const none = x.t("torrents.limits.none");
  return (
    <div className="grid gap-x-10 gap-y-6 @2xl/pane:grid-cols-2">
      {ends.dialog}
      <Group title={x.t("torrents.ask.after")}>
        <OneOf
          label={x.t("torrents.ask.after")}
          value={own === undefined ? "usual" : kindOfSharing(own)}
          options={[
            {
              key: "usual",
              label: x.t(
                t.category?.sharing === undefined
                  ? "torrents.limits.usual"
                  : "torrents.limits.asCategory",
              ),
            },
            ...kindsOfSharing.map((key) => ({ key, label: x.t(`torrents.ask.${key}`) })),
          ]}
          onPick={(to) => void share(to === "usual" ? null : ruleOfKind(to, backOf(usual)))}
        />
        {back ? (
          <>
            <Line name={x.t("torrents.limits.ratio")}>
              {(id) => (
                <NumberField
                  again={backs}
                  labelledBy={id}
                  value={back.ratio}
                  placeholder={none}
                  set={(ratio) => goal({ ratio })}
                />
              )}
            </Line>
            <Line name={x.t("torrents.limits.hours")}>
              {(id) => (
                <NumberField
                  again={backs}
                  labelledBy={id}
                  value={back.hours}
                  placeholder={none}
                  set={(hours) => goal({ hours })}
                />
              )}
            </Line>
          </>
        ) : null}
        {turns("superSeed")}
      </Group>
      <Group title={x.t("torrents.limits.speed")}>
        {(["down", "up"] as const).map((key) => (
          <Line key={key} name={x.t(`torrents.limits.${key}`)}>
            {() => (
              <SpeedField
                name={x.t(`torrents.limits.${key}`)}
                value={t.spec[key]}
                placeholder={none}
                set={(to) => void put({ [key]: to ?? null })}
              />
            )}
          </Line>
        ))}
        {(["connections", "uploads"] as const).map((key) => (
          <Line key={key} name={x.t(`torrents.limits.${key}`)}>
            {(id) => (
              <NumberField
                labelledBy={id}
                value={t.spec[key]}
                placeholder={x.t("torrents.limits.usual")}
                whole
                set={(to) => void put({ [key]: to ?? null })}
              />
            )}
          </Line>
        ))}
      </Group>
      <Group title={x.t("torrents.limits.how")}>
        {turns("inOrder")}
        {turns("endsFirst")}
        {turns("first")}
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}
function Line({ name, children }: { name: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <span id={id}>{name}</span>
      {children(id)}
    </div>
  );
}
