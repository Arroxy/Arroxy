import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: { buildFromTemplate: (t: unknown) => t } }));

const { menuTemplate } = await import("../src/menu.ts");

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

it("Help's Feedback and What's new show their places in the window, and Discord and Telegram open their web pages", () => {
  const { a, did } = acts();
  const sub = menuTemplate("darwin", "Arroxy", a)![3]!.submenu as unknown as ReadonlyArray<{
    label?: string;
    click?: () => void;
  }>;
  expect(labels(sub)).toEqual(["Feedback", "Discord", "Telegram", "What's new"]);
  for (const i of sub) i.click!();
  expect(did[0]).toBe("go feedback");
  expect(did[1]).toBe("open https://discord.gg/ueGvXwQH8y");
  expect(did[2]).toBe("open https://t.me/arroxy_app");
  expect(did[3]).toBe("go notes");
});

it("⌘W closes the window: a macOS menu has Electron's Close, whose shortcut it is", () => {
  const { a } = acts();
  const roles = menuTemplate("darwin", "Arroxy", a)!.flatMap((m) =>
    (Array.isArray(m.submenu) ? m.submenu : []).map((i) => i.role),
  );
  expect(roles).toContain("close");
});
