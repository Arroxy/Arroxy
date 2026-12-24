import { expect, it, onTestFinished } from "vitest";
import { enablePseudo, i18n } from "../src/lib/i18n.ts";

// en-XA shows each string a third longer, so the layout checks see room for
// longer languages, but never longer than a translation may be: a string
// whose source gives a limit (coming.songIdentification.name: 20) stays
// within it, brackets and all, and one with no room for brackets is only
// accented.
it("shows en-XA a third longer, accented and bracketed, but a string with a limit no longer than its limit", async () => {
  enablePseudo();
  await i18n.changeLanguage("en-XA");
  onTestFinished(async () => {
    await i18n.changeLanguage("en");
  });
  const t = i18n.t;
  expect(t("agents.copyPrompt")).toBe("[Çöþý þŕöɱþţ one]");
  expect(t("explore.download")).toBe("[Đöŵñļöåđ o]");
  expect(t("coming.songIdentification.name")).toBe("Šöñĝ îđéñţîƒîçåţîöñ");
});
