import { unmarked } from "../lib/direction";

// The line a person pastes into a coding agent to connect it, the same on
// every computer: it has the agent run `arroxy agents prompt`, the CLI's copy
// of the Agents screen's prompt, and follow it.  The Agents screen shows it
// and every README gives it, which a test holds to this catalog's
// `agents.fixedLine` in each README's language.  Its commands and the site's
// name are never translated.
export const agentLine = (
  t: (key: "agents.fixedLine", values: Readonly<Record<string, string>>) => string,
): string =>
  unmarked(
    t("agents.fixedLine", {
      command: "`arroxy agents prompt`",
      fallback: "`~/.local/bin/arroxy agents prompt`",
      site: "arroxy.com",
    }),
  );
