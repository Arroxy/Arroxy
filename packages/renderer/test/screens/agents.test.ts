// The Agents screen in the desktop app's window, on the shell's stand-in:
// adding Arroxy to an agent app, the prompt for a coding agent, and the
// entry and command line for any other.
// Shows: agents.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { addedTo, answer } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const agents = (p: Page) => p.getByRole("button", { name: "Agents", exact: true }).first().click();

// What a host needs to start Arroxy's MCP server, as the app's shell says.
test("in the app, Agents adds Arroxy to Claude Desktop, Grok Build, VS Code, LM Studio and Kiro by a button each, saying so when the app didn't open, and Copy prompt, which lists the coding agents it works with, puts the coding agents' prompt, which Show the prompt shows, on the clipboard", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await answer(p, { command: { _tag: "installed", where: "/home/user/.local/bin/arroxy" } });
  await agents(p);
  const apps = p.locator('[data-found="Add to an app"]');
  await expect(apps.getByRole("button")).toHaveText([
    "Claude Desktop",
    "Grok Build",
    "VS Code",
    "LM Studio",
    "Kiro",
  ]);
  await a11y("Agents, the command installed");
  await apps.getByRole("button", { name: "Add Arroxy to Claude Desktop" }).click();
  await apps.getByRole("button", { name: "Add Arroxy to Grok Build" }).click();
  await answer(p, { addedTo: { _tag: "no_app" } });
  await apps.getByRole("button", { name: "Add Arroxy to LM Studio" }).click();
  await expect(p.getByText("LM Studio didn't open. Install it, then try again.")).toBeVisible();
  expect(await addedTo(p)).toEqual(["claude", "cursor", "lmstudio"]);
  const agentsRow = p.locator('[data-found="Coding agents"]');
  // The prompt as the shell gives it (the stand-in's: the entry under a line).
  const prompt = `Add Arroxy's MCP server to your MCP settings.\n${JSON.stringify(
    { command: "/home/user/.local/bin/arroxy", args: ["mcp"] },
    null,
    2,
  )}`;
  await expect(
    agentsRow.getByRole("list", { name: "Works with" }).getByRole("listitem"),
  ).toHaveText([
    "Claude Code",
    "Codex",
    "Gemini CLI",
    "GitHub Copilot",
    "Grok Build",
    "Devin Desktop",
    "Zed",
    "Cline",
    "OpenCode",
    "Goose",
    "Kiro",
  ]);
  await expect(agentsRow.locator("pre")).toBeHidden();
  await agentsRow.getByRole("button", { name: "Show the prompt" }).click();
  await expect(agentsRow.locator("pre")).toHaveText(prompt);
  await agentsRow.getByRole("button", { name: "Copy prompt" }).click();
  // Windows' clipboard ends each line with \r\n.
  const copied = () =>
    p.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, "\n"));
  await expect.poll(copied).toBe(prompt);
});

test("in the app, Agents' Other apps shows the entry for an agent host's settings and the command it runs, each put on the clipboard by its Copy, the variables the command needs, and that a host can let write run unasked while delete keeps asking", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await answer(p, { command: { _tag: "installed", where: "/home/user/.local/bin/arroxy" } });
  await agents(p);
  const show = p.locator('[data-found="Other apps"]').getByRole("button", { name: "Show" });
  await show.click();
  const entry = p.locator('[data-found="Entry for the host\'s settings"]');
  const line = p.locator('[data-found="Command the host runs"]');
  const config = JSON.stringify(
    { mcpServers: { arroxy: { command: "/home/user/.local/bin/arroxy", args: ["mcp"] } } },
    null,
    2,
  );
  await expect(entry.locator("pre")).toHaveText(config);
  await expect(line.locator("pre")).toHaveText("/home/user/.local/bin/arroxy mcp");
  await expect(p.locator('[data-found="Permissions"]')).toContainText(
    "A host's per-tool permissions can let write run without asking and keep delete asking each time.",
  );
  await a11y("Agents, Other apps shown");
  // Windows' clipboard ends each line with \r\n.
  const clipboard = () =>
    p.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, "\n"));
  await entry.getByRole("button", { name: "Copy the entry for the host's settings" }).click();
  await expect.poll(clipboard).toBe(config);
  await line.getByRole("button", { name: "Copy the command the host runs" }).click();
  await expect.poll(clipboard).toBe("/home/user/.local/bin/arroxy mcp");
  // Without the command, the host runs the app's binary, which needs Node mode.
  await answer(p, { command: { _tag: "removed" } });
  await p.getByRole("button", { name: "Downloads", exact: true }).first().click();
  await agents(p);
  await show.click();
  await expect(line).toContainText("with ELECTRON_RUN_AS_NODE=1 set for it");
});

test("Agents says why an install no agent host could keep a command for has no entry, and in a browser that it belongs to the desktop app", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, { agentHost: { _tag: "unsupported", reason: "portable" } });
  await agents(p);
  await expect(p.locator('[data-found="Add to an app"]')).toContainText(
    "The portable build unpacks itself into a new folder each time it starts",
  );
  await expect(p.getByRole("button", { name: /^Copy/ })).toHaveCount(0);
  await expect(p.getByRole("button", { name: /^Add Arroxy/ })).toHaveCount(0);
  const { page: web } = await journey(browser, "fresh");
  await agents(web);
  await expect(
    web.getByText("An agent host starts Arroxy on the computer the desktop app is installed on"),
  ).toBeVisible();
});
