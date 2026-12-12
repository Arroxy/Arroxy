// A language whose words couldn't be fetched, as the phone web app's can't
// when its network drops, is fetched again the next time it is shown.
import { beforeAll, expect, it, vi } from "vitest";
import ar from "../src/locales/ar.json" with { type: "json" };

let offline = true;
// While set, a fetch waits for it: a slow network.
let slow: Promise<void> | undefined;
vi.mock("@arroxy/client/language", async (real) => {
  const actual = await real<typeof import("@arroxy/client/language")>();
  return {
    ...actual,
    loadCatalog: async (lang: string) => {
      await slow;
      if (offline) throw new Error("offline");
      return actual.loadCatalog(lang);
    },
  };
});

const { i18n, showLanguage } = await import("../src/lib/i18n.ts");

const page = { lang: "", dir: "" };
beforeAll(() => {
  vi.stubGlobal("document", { documentElement: page });
});

it("shows a language whose words failed to load in English, and in its own words when it is picked again", async () => {
  await showLanguage("ar");
  expect(page).toEqual({ lang: "en", dir: "ltr" });
  offline = false;
  await showLanguage("en");
  await showLanguage("ar");
  expect(page).toEqual({ lang: "ar", dir: "rtl" });
  expect(i18n.t("nav.queue")).toBe(ar.nav.queue);
});

it("shows the language picked last, though an earlier pick's words arrive after it", async () => {
  offline = false;
  let arrive = () => {};
  slow = new Promise((r) => (arrive = r));
  const uk = showLanguage("uk");
  await showLanguage("en");
  arrive();
  await uk;
  expect(page).toEqual({ lang: "en", dir: "ltr" });
  expect(i18n.resolvedLanguage).toBe("en");
});
