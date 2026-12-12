import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: { buildFromTemplate: (t: unknown) => t } }));

const { menuTemplate, takesFeedback } = await import("../src/menu.ts");

const acts = () => {
  const did: Array<string> = [];
  return {
    did,
    a: {
      go: (g: string) => void did.push(`go ${g}`),
      quit: () => void did.push("quit"),
      open: (u: string) => void did.push(`open ${u}`),
      feedback: true,
    },
  };
};
const labels = (items: ReadonlyArray<{ label?: string | undefined }> | undefined) =>
  (items ?? []).map((i) => i.label).filter(Boolean);

it("macOS has Arroxy, Edit, Window and Help; Windows and Linux have no menu", () => {
  const { a } = acts();
  const t = menuTemplate("darwin", "Arroxy", a)!;
  expect(t.map((m) => m.label ?? m.role)).toEqual(["Arroxy", "Edit", "windowMenu", "help"]);
  expect(menuTemplate("win32", "Arroxy", a)).toBeUndefined();
  expect(menuTemplate("linux", "Arroxy", a)).toBeUndefined();
});

it("a checkout's dev menu comes before Window on macOS and is the whole menu on Windows and Linux", () => {
  const { a } = acts();
  const dev = { label: "Scenarios" };
  expect(menuTemplate("darwin", "Arroxy", a, dev)!.map((m) => m.label ?? m.role)).toEqual([
    "Arroxy",
    "Edit",
    "Scenarios",
    "windowMenu",
    "help",
  ]);
  expect(menuTemplate("win32", "Arroxy", a, dev)).toEqual([dev]);
  expect(menuTemplate("linux", "Arroxy", a, dev)).toEqual([dev]);
});

it("the Arroxy menu's About, Settings… and Quit act on the window and the app", () => {
  const { a, did } = acts();
  const sub = menuTemplate("darwin", "Arroxy", a)![0]!.submenu as unknown as ReadonlyArray<{
    label?: string;
    accelerator?: string;
    click?: () => void;
  }>;
  const item = (l: string) => sub.find((i) => i.label === l)!;
  item("About Arroxy").click!();
  item("Settings…").click!();
  item("Quit Arroxy").click!();
  expect(did).toEqual(["go about", "go settings", "quit"]);
  expect(item("Settings…").accelerator).toBe("Cmd+,");
});

it("Help's Feedback and What's new show their places in the window and Discord opens a web page", () => {
  const { a, did } = acts();
  const sub = menuTemplate("darwin", "Arroxy", a)![3]!.submenu as unknown as ReadonlyArray<{
    label?: string;
    click?: () => void;
  }>;
  expect(labels(sub)).toEqual(["Feedback", "Discord", "What's new"]);
  for (const i of sub) i.click!();
  expect(did[0]).toBe("go feedback");
  expect(did[1]).toBe("open https://discord.gg/ueGvXwQH8y");
  expect(did[2]).toBe("go notes");
});

it("Help has Feedback only where the core's answer is its feedback record, not where it is absent or the core gave none", () => {
  const { a } = acts();
  const help = (answer: unknown) =>
    labels(
      menuTemplate("darwin", "Arroxy", { ...a, feedback: takesFeedback(answer) })![3]!
        .submenu as unknown as ReadonlyArray<{ label?: string }>,
    );
  expect(help({ _tag: "feedback", ref: { _tag: "feedback" } })).toEqual([
    "Feedback",
    "Discord",
    "What's new",
  ]);
  expect(help({ _tag: "absent", ref: { _tag: "feedback" } })).toEqual(["Discord", "What's new"]);
  expect(help(undefined)).toEqual(["Discord", "What's new"]);
});

it("Edit carries the roles copy and paste in fields need", () => {
  const { a } = acts();
  const sub = menuTemplate("darwin", "Arroxy", a)![1]!.submenu as unknown as ReadonlyArray<{
    role?: string;
  }>;
  expect(sub.map((i) => i.role).filter(Boolean)).toEqual(
    expect.arrayContaining(["cut", "copy", "paste", "selectAll"]),
  );
});
