// What Settings' AI page and the model picker both say of a service.
import { useText } from "@/i18n";
import { type AiService, useStoreNow } from "@/store";
import { unsaved, type Unsaved, unsavedToast } from "@/view/refused";

/** Where a program or an app is got, by its service's id. */
export const sites: Readonly<Record<string, string>> = {
  claude: "https://claude.com/product/claude-code",
  codex: "https://developers.openai.com/codex",
  opencode: "https://opencode.ai",
  ollama: "https://ollama.com",
  lmstudio: "https://lmstudio.ai",
};
/** Where a company gives its keys. */
export const keyPages: Readonly<Record<string, string>> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com/settings/keys",
  openrouter: "https://openrouter.ai/settings/keys",
};

/** Who is signed in to a program, as it says: an email, which shows only when asked for, and the plan. */
export const accountOf = (s: AiService): { readonly mail?: string; readonly plan?: string } => {
  const [first = "", ...rest] = (s.account ?? "").split(", ");
  const plan = first.includes("@") ? rest.join(", ") : (s.account ?? "");
  return { ...(first.includes("@") ? { mail: first } : {}), ...(plan === "" ? {} : { plan }) };
};

/** The service its site and its mark go by: of a second account, the program's own. */
export const programOf = (s: AiService): string => s.program ?? s.ref.id;

/** The troubles that are a service's own, for every question alike, and over once it is ready again (contract, `AiTrouble`). */
const itsOwn: ReadonlySet<string> = new Set([
  "missing",
  "outdated",
  "signed_out",
  "limit",
  "unreachable",
]);
/** Whether what kept an AI from answering is over, as the one picked now is `ready`. */
export const isOver = (trouble: string | undefined, ready: boolean): boolean =>
  ready && trouble !== undefined && itsOwn.has(trouble);

/** How a service stands, in a few words. */
export function useStanding() {
  const x = useText();
  const say = (key: string, values: Record<string, unknown> = {}) =>
    x.t(`settings.ai.standing.${key}`, values);
  return (s: AiService): string => {
    const byKey = s.kind === "key" || s.hasKey;
    switch (s.state) {
      case "checking":
        return say("checking");
      case "signing_in":
        return say("signingIn");
      case "unset":
        return say("needsKey");
      case "ready": {
        const { plan } = accountOf(s);
        return s.kind === "agent" && plan !== undefined
          ? say("signedIn", { plan })
          : say(s.kind === "computer" ? "running" : s.kind === "key" ? "keyWorks" : "ready");
      }
      case "trouble":
        switch (s.trouble) {
          case "signed_out":
            return say(byKey ? "keyRefused" : s.kind === "address" ? "needsKey" : "signedOut");
          case "missing":
            return say("notInstalled");
          case "unreachable":
            return say(s.kind === "computer" && !s.elsewhere ? "notRunning" : "noAnswer");
          case "limit":
            return s.until === undefined
              ? say("limit")
              : say("limitUntil", { time: x.time(s.until) });
          case "outdated":
            return say("outdated");
          default:
            return say("failed");
        }
      case "off":
        return say("off");
      default: // one a newer core has
        return x.t(`code.value.AiState.${s.state as string}`, { defaultValue: s.state as string });
    }
  };
}

/** Writes to services; `tell` says in a toast why one wasn't saved. */
export function useServiceWrite() {
  const now = useStoreNow();
  const write = (of: ReadonlyArray<AiService>, patch: object): Promise<Unsaved | undefined> =>
    unsaved(now().edit(of.map(({ ref }) => ({ ref, patch }) as never)));
  return {
    write,
    tell: async (of: ReadonlyArray<AiService>, patch: object) => {
      const no = await write(of, patch);
      if (no !== undefined) now().toast(unsavedToast(no));
    },
  };
}

/** Whether the core refused what was typed itself, which its own words say too little of. */
export const notTaken = (u: Unsaved | undefined): boolean =>
  u !== undefined && "lines" in u && u.lines.some((l) => l.code === "not_settable");
