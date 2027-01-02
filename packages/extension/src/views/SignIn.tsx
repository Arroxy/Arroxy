// The window that asks before a download uses the person's sign-in: for the
// cookies of a site, in our words before the browser's own question, or for
// their yes where the download was added from outside the site.

import { Loader2 } from "lucide-react";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cookiesNeed } from "../background/settings.ts";
import { browser } from "../browser.ts";
import type { Row, SignInAsked, SignInWindow } from "../kinds.ts";
import { list, t, whyNot } from "../words.ts";
import { unsettle } from "./calm.ts";
import { ask, useTold } from "./store.ts";

const Says = ({ title, children }: { title: string; children?: ReactNode }) => (
  <section className="flex flex-1 flex-col justify-center gap-3 p-6">
    <h2 className="text-lg font-semibold text-balance">{title}</h2>
    {children}
  </section>
);
const Ways = ({ children }: { children: ReactNode }) => (
  <div className="mt-2 flex flex-wrap gap-2">
    {children}
    <Button variant="outline" onClick={() => window.close()}>
      {t("signIn.not")}
    </Button>
  </div>
);
const Over = ({ title, text }: { title: string; text: string }) => (
  <Says title={title}>
    <p role="status">{text}</p>
    <div>
      <Button onClick={() => window.close()}>{t("pick.close")}</Button>
    </div>
  </Says>
);

export function SignIn() {
  const s = useTold("signIn");
  const row = useTold("row");
  const asks = row?.mark.is === "person" ? row.mark.signIn : undefined;
  // Of a download, only what it asks by now is shown.
  const knows =
    s !== undefined &&
    (s.task === undefined || row !== undefined) &&
    (asks === undefined || asks.site === s.site);
  if (!knows || (s.domains === undefined && s.no === undefined))
    return (
      <div role="status" className="grid flex-1 place-items-center">
        <Loader2 className="size-5 text-muted-foreground motion-safe:animate-spin" aria-hidden />
        <span className="sr-only">{t("signIn.looking")}</span>
      </div>
    );
  const site = s.domains?.[0] ?? s.site;
  if (row && asks?.ask === "yes") return <MayIt row={row} asks={asks} site={site} />;
  if (s.said === "on")
    return (
      <Over
        title={t(s.unsure ? "signIn.doneUnsure" : "signIn.done", { site })}
        text={t("signIn.doneText")}
      />
    );
  if (s.said === "with")
    return <Over title={t("signIn.with", { site })} text={t("signIn.withText")} />;
  if (s.said === "without")
    return <Over title={t("signIn.without")} text={t("signIn.withoutText", { site })} />;
  if (s.task !== undefined && asks === undefined)
    return <Over title={t("signIn.over")} text={t("signIn.overText")} />;
  if (s.domains === undefined)
    return (
      <Says title={t("signIn.cant", { site })}>
        <p role="status">{whyNot(s.no ?? "other")}</p>
      </Says>
    );
  return <MayRead s={s} site={site} domains={s.domains} />;
}

/** Whether a download may use the sign-in Arroxy has. */
function MayIt({ row, asks, site }: { row: Row; asks: SignInAsked; site: string }) {
  const { because, source, page, account } = asks;
  // Before the buttons can be pressed at all.
  useLayoutEffect(unsettle, [asks.site, because, source, page, account]);
  const says = (may: boolean) =>
    ask({
      is: "signInMay",
      may,
      site: asks.site,
      ...(source === undefined ? {} : { source }),
      ...(account === undefined ? {} : { account }),
    });
  return (
    <Says title={t("signIn.askTitle", { site })}>
      <div className="rounded-md border p-3">
        <p className="line-clamp-3 font-medium break-words">
          <bdi>{row.title}</bdi>
        </p>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {t("signIn.askLink", { site: row.site })}
        </p>
      </div>
      <p>
        {because === "private" ||
        because === "took_over" ||
        because === "container" ||
        because === "unheard" ||
        because === "changed"
          ? t(`signIn.because.${because}`, { site })
          : page === undefined
            ? t("signIn.because.unsaid")
            : t("signIn.because.elsewhere", { page, site })}
      </p>
      <p>
        {source === undefined ? null : `${t(`signIn.source.${source}`, { site })} `}
        {t("signIn.askText")}
      </p>
      <Ways>
        <Button onClick={() => says(true)}>{t("signIn.use")}</Button>
        <Button variant="outline" onClick={() => says(false)}>
          {t("signIn.try")}
        </Button>
      </Ways>
    </Says>
  );
}

/** Whether Arroxy may read a site's cookies, before the browser asks the same. */
function MayRead({
  s,
  site,
  domains,
}: {
  s: SignInWindow;
  site: string;
  domains: ReadonlyArray<string>;
}) {
  const [busy, setBusy] = useState(false);
  const all = list(domains);
  useLayoutEffect(unsettle, [all]);
  const use = async () => {
    setBusy(true);
    // Straight from the press, or the browser asks nothing.
    const yes = await browser.permissions.request(cookiesNeed(browser, domains)).catch(() => false);
    ask({ is: "signInUse", site: s.site, domains, yes });
    setBusy(false);
  };
  return (
    <Says title={t(s.unsure ? "signIn.titleUnsure" : "signIn.title", { site })}>
      <p>{t("signIn.text", { sites: all })}</p>
      {s.unsure ? <p>{t("signIn.unsure", { site })}</p> : null}
      <p className="text-muted-foreground">{t("signIn.only", { sites: all })}</p>
      <p className="text-muted-foreground">{t("signIn.risk")}</p>
      {s.no === undefined ? null : (
        <p role="alert" className="font-medium">
          {whyNot(s.no)}
        </p>
      )}
      <Ways>
        <Button disabled={busy || s.busy === true} onClick={() => void use()}>
          {t("signIn.use")}
        </Button>
      </Ways>
    </Says>
  );
}
