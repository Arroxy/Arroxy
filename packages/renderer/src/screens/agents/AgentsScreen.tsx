// Agents: adding Arroxy's MCP server to an AI agent's host on
// this computer, as the shell says (`AgentHost`, the command `arroxy mcp
// --help` prints).  An app with its own install link, or Claude Desktop's
// install file, is added in one click, the app asking the person first; a
// coding agent is given a prompt to add it to its own settings; any other
// host takes the entry or the command line under Other.  Arroxy never
// writes another app's settings itself.  Last, what the host's permissions
// can do with the tool that deletes, which no app sets ahead.
import { useEffect, useState, type ReactNode, type SVGProps } from "react";
import { ChevronRight, Copy } from "lucide-react";
import type { AgentApp, AgentHost } from "@arroxy/client/bridge";
import {
  ClaudeCodeMark,
  ClaudeMark,
  ClineMark,
  CodexMark,
  DevinMark,
  GeminiCliMark,
  GitHubCopilotMark,
  GooseMark,
  GrokMark,
  KiroMark,
  LMStudioMark,
  OpenCodeMark,
  VSCodeMark,
  VSCodiumMark,
  ZedMark,
} from "@/components/brand-icons";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Group, Page, Row } from "@/components/page";
import { type Shell, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentLine } from "@/view/agentLine";

const code = "rounded-sm bg-muted px-1 font-mono";
const disclosure =
  "group flex items-center gap-1 rounded-md text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50";
const chevron =
  "size-4 shrink-0 transition-transform group-data-panel-open:rotate-90 group-data-open:rotate-90";

// The apps' own names, which no language changes.
const appNames: Record<AgentApp, string> = {
  claude: "Claude Desktop",
  cursor: "Grok Build",
  vscode: "VS Code",
  vscodium: "VSCodium",
  lmstudio: "LM Studio",
  kiro: "Kiro",
};
// Each app's mark beside its name (components/brand-icons.tsx).
const appMarks: Record<AgentApp, (props: SVGProps<SVGSVGElement>) => ReactNode> = {
  claude: ClaudeMark,
  cursor: GrokMark,
  vscode: VSCodeMark,
  vscodium: VSCodiumMark,
  lmstudio: LMStudioMark,
  kiro: KiroMark,
};
// The coding agents the prompt works with: each adds a local stdio MCP
// server to its own settings, by file or command.  Their current brand names.
const codingAgents: ReadonlyArray<{
  name: string;
  Mark: (p: SVGProps<SVGSVGElement>) => ReactNode;
}> = [
  { name: "Claude Code", Mark: ClaudeCodeMark },
  { name: "Codex", Mark: CodexMark },
  { name: "Gemini CLI", Mark: GeminiCliMark },
  { name: "GitHub Copilot", Mark: GitHubCopilotMark },
  { name: "Grok Build", Mark: GrokMark },
  { name: "Devin Desktop", Mark: DevinMark },
  { name: "Zed", Mark: ZedMark },
  { name: "Cline", Mark: ClineMark },
  { name: "OpenCode", Mark: OpenCodeMark },
  { name: "Goose", Mark: GooseMark },
  { name: "Kiro", Mark: KiroMark },
];
// A block of text to copy, under its row's name, the row's width: a long
// line wraps, anywhere in a path, keeping its indentation, so all of it
// shows in a narrow window; Copy takes it as written.
const block =
  "basis-full rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]";

/** The screen: the group below in the desktop app, else why it isn't here. */
export function AgentsScreen() {
  const s = useStore();
  const x = useText();
  return (
    <Page title={x.t("nav.agents")}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
        {s.shell ? (
          <McpServer shell={s.shell} />
        ) : (
          <p className="text-sm text-muted-foreground">{x.t("agents.desktopOnly")}</p>
        )}
      </div>
    </Page>
  );
}

function McpServer({ shell }: { shell: Shell }) {
  const x = useText();
  // Undefined until the shell answers.
  const [host, setHost] = useState<AgentHost>();
  const [unread, setUnread] = useState<string>();
  useEffect(() => {
    let shown = true;
    shell.command.host().then(
      (h) => shown && setHost(h),
      (e: unknown) => shown && setUnread(x.failure(e)),
    );
    return () => void (shown = false);
  }, [shell]);
  const [other, setOther] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const vars = host?._tag === "runs" ? Object.entries(host.env).map(([k, v]) => `${k}=${v}`) : [];
  return (
    <Group title={x.t("agents.title")} hint={x.t("agents.titleHint")}>
      {unread !== undefined ? (
        <Row label={x.t("agents.apps")} hint={x.t("agents.notRead", { reason: unread })} />
      ) : host === undefined ? null : host._tag === "unsupported" ? (
        <Row label={x.t("agents.apps")} hint={x.t(`agents.unsupported.${host.reason}`)} />
      ) : (
        <>
          <Row label={x.t("agents.apps")} hint={x.t("agents.appsHint")}>
            <div className="flex flex-wrap gap-2">
              {host.apps.map((app) => (
                <AddTo key={app} app={app} shell={shell} />
              ))}
            </div>
          </Row>
          <Row label={x.t("agents.prompt")} hint={x.t("agents.promptHint")}>
            <CopyButton text={host.prompt} shown={x.t("agents.copyPrompt")} />
            <ul
              role="list"
              aria-label={x.t("agents.worksWith")}
              className="m-0 flex basis-full list-none flex-wrap gap-x-4 gap-y-2 p-0 text-xs text-muted-foreground"
            >
              {codingAgents.map(({ name, Mark }) => (
                <li key={name} className="flex items-center gap-1.5">
                  <Mark className="size-4 shrink-0" />
                  {name}
                </li>
              ))}
            </ul>
            {host.onPath ? <FixedLine /> : null}
            <Collapsible className="basis-full" open={prompt} onOpenChange={setPrompt}>
              <CollapsibleTrigger className={disclosure}>
                <ChevronRight className={cn(chevron, "rtl:-scale-x-100")} aria-hidden />
                {x.t(prompt ? "agents.hidePrompt" : "agents.showPrompt")}
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2">
                <pre className={block} dir="ltr">
                  {host.prompt}
                </pre>
              </CollapsibleContent>
            </Collapsible>
          </Row>
          <Row label={x.t("agents.other")} hint={x.t("agents.otherHint")}>
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={other}
              onClick={() => setOther(!other)}
              className="group"
              data-open={other ? "" : undefined}
            >
              <ChevronRight className={cn(chevron, "rtl:-scale-x-100")} aria-hidden />
              {x.t(other ? "agents.hide" : "agents.show")}
            </Button>
          </Row>
        </>
      )}
      {host?._tag === "runs" && other ? (
        <>
          <Row label={x.t("agents.entry")} hint={x.t("agents.entryHint")}>
            <CopyButton text={host.config} label={x.t("agents.copyEntry")} />
            <pre className={block} dir="ltr">
              {host.config}
            </pre>
          </Row>
          <Row
            label={x.t("agents.line")}
            hint={
              vars.length === 0
                ? x.t("agents.lineHint")
                : withCode(x.t("agents.lineEnv", { env: "" }), vars.join(" "))
            }
          >
            <CopyButton text={host.line} label={x.t("agents.copyLine")} />
            <pre className={block} dir="ltr">
              {host.line}
            </pre>
          </Row>
        </>
      ) : null}
      <Row
        label={x.t("agents.permissions")}
        hint={withCode(
          x.t("agents.permissionsHint", { write: "", delete: "" }),
          "write",
          "delete",
        )}
      />
    </Group>
  );
}

// The line for a coding agent (`agentLine`), which needs this app's command
// on the PATH; the same line works on any computer with Arroxy.
function FixedLine() {
  const x = useText();
  const line = agentLine(x.t);
  return (
    <div className="flex basis-full flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{x.t("agents.fixedLineHint")}</p>
      <CopyButton text={line} label={x.t("agents.copyFixedLine")} />
      <p className={block}>{line}</p>
    </div>
  );
}

// A sentence whose ``, ``… stand for `words`, each set as code.
const withCode = (sentence: string, ...words: ReadonlyArray<string>): ReactNode =>
  sentence.split(/([-])/).map((part, i) => {
    const at = part.length === 1 ? part.charCodeAt(0) - 0xe000 : -1;
    return at >= 0 && at < words.length ? (
      <code key={i} className={code} dir="ltr">
        {words[at]}
      </code>
    ) : (
      part
    );
  });

// Opens the app at its own prompt to add Arroxy; says so only when no app
// opened, since an opened app shows itself.
function AddTo({ app, shell }: { app: AgentApp; shell: Shell }) {
  const s = useStore();
  const x = useText();
  const name = appNames[app];
  const Mark = appMarks[app];
  // Until the app opened: a second click would open it twice.
  const [opening, setOpening] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={x.t("agents.addTo", { app: name })}
      disabled={opening}
      onClick={() => {
        setOpening(true);
        void shell.command
          .addTo(app)
          .then(
            (r) =>
              r._tag === "opened"
                ? undefined
                : r._tag === "no_app"
                  ? s.toast({ key: "agents.noApp", values: { app: name } })
                  : s.toast({ key: `agents.unsupported.${r.reason}` }),
            (e: unknown) =>
              s.toast({
                key: "agents.notAdded",
                values: { app: name, reason: x.failure(e) },
              }),
          )
          .finally(() => setOpening(false));
      }}
    >
      <Mark />
      {name}
    </Button>
  );
}

// `label` names a Copy button for screen readers; a button that says what
// it copies (`shown`) needs none.
function CopyButton({ text, label, shown }: { text: string; label?: string; shown?: string }) {
  const s = useStore();
  const x = useText();
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={label}
      onClick={() =>
        void (
          navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("No clipboard"))
        ).then(
          () => s.toast({ key: "agents.copied" }),
          () => s.toast({ key: "agents.notCopied" }),
        )
      }
    >
      <Copy aria-hidden />
      {shown ?? x.t("agents.copy")}
    </Button>
  );
}
