// A language whose words couldn't be fetched, as the phone web app's can't
// when its network drops, is fetched again the next time it is shown.
import { beforeAll, expect, it, vi } from "vitest";
import ar from "../src/locales/ar.json" with { type: "json" };
import { catalogFile } from "./catalogFiles.ts";

let offline = true;
vi.stubGlobal("fetch", async (url: string | URL) => {
  if (offline) throw new TypeError("Failed to fetch");
  return catalogFile(url);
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
