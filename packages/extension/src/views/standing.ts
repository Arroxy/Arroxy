// How Arroxy stands, in the same words wherever a page of ours says it.

import { browser } from "../browser.ts";
import type { Standing } from "../channel.ts";
import { t, whyNot } from "../words.ts";

export interface Said {
  readonly title: string;
  readonly text?: string;
  /** A press can open it. */
  readonly opens?: true;
  /** It won't get past this by itself. */
  readonly wrong?: true;
}
/**
 * Where a person without Arroxy gets it: absent in a package whose store only
 * people who have Arroxy are sent to, and the words then say just to open it.
 */
export const SITE = browser.runtime.getManifest().homepage_url;

/** None while it is ready, or while that isn't known yet. */
export const standingWords = (s: Standing | undefined): Said | undefined => {
  switch (s?.is) {
    case undefined:
    case "unknown":
    case "ready":
      return undefined;
    case "missing":
      return {
        title: t("popup.missing"),
        text: t(SITE === undefined ? "popup.worksWith" : "popup.missingText"),
        wrong: true,
      };
    case "closed":
    case "stopping":
      return { title: t("popup.isClosed"), text: t("popup.opens"), opens: true };
    case "starting":
      return { title: t("popup.opening"), text: t("popup.starts") };
    case "migrating":
      return { title: t("popup.upgrading"), text: t("popup.starts") };
    case "late":
      return { title: whyNot(s.is), wrong: true, opens: true };
    case "off":
    case "core_older":
    case "extension_older":
    case "failed":
      return { title: whyNot(s.is), wrong: true };
  }
};
