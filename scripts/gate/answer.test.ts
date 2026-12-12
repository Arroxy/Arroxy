import { describe, expect, it } from "vitest";
import { answerProblem, type Expected, flatpakUpdateScript, type How } from "./answer.ts";

const FROM_APP: How = { code: "from_app" };
const LINK: How = { code: "steps", params: { link: "https://example.test/releases" } };
const COMMAND: How = { code: "steps", params: { command: "flatpak update x.y.Z", quit: true } };

describe("the update answer a parent's package gives", () => {
  it.each<[Expected, How | undefined, string | undefined]>([
    ["from_app", FROM_APP, undefined],
    ["link", LINK, undefined],
    [{ command: "flatpak update x.y.Z" }, COMMAND, undefined],
    ["from_app", LINK, "the update answer is a link, where the package says from_app"],
    ["link", FROM_APP, "the update answer is from_app, where the package says link"],
    [
      { command: "flatpak update x.y.Z" },
      LINK,
      "the update answer is a link, where the package says the command flatpak update x.y.Z",
    ],
    [
      { command: "flatpak update x.y.Z" },
      { code: "steps", params: { command: "flatpak update other" } },
      "the update answer is the command flatpak update other, where the package says the command flatpak update x.y.Z",
    ],
    ["from_app", undefined, "the update answer is no update, where the package says from_app"],
  ])("%j given %j: %s", (expected, how, problem) => {
    expect(answerProblem(expected, how)).toBe(problem);
  });
});

describe("the script that updates a Flatpak", () => {
  it("runs the command the parent shows with its questions answered, only after finding the app's origin repository, and says why when its bundle names none", () => {
    const script = flatpakUpdateScript("flatpak update x.y.Z");
    expect(script).toContain("flatpak update x.y.Z --user --noninteractive -y 2>&1");
    // The check comes first: no origin address, no update.
    expect(script.indexOf('"arroxy-origin"')).toBeLessThan(script.indexOf("flatpak update x.y.Z"));
    expect(script).toContain("exit 3");
    expect(script).toContain("its bundle is unsigned, as a dry run's is");
  });
});
