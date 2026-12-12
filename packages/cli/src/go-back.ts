// `arroxy rollback show`: the steps of going back to old Arroxy from this
// install, numbered, each in the catalog's words, as the window's pane shows
// them; the file to download and a command a step names on lines of
// their own, ready to copy.  Don't start
// at login is the record's own action, `arroxy rollback turn-off-start-at-login`.

import { text } from "@arroxy/client/text";
import { say, wordsFor } from "./say.ts";

type Obj = { readonly [k: string]: unknown };

/** What `arroxy rollback show` says where this Arroxy wasn't installed over an earlier one. */
export const noWayBack = say("goBack.noWayBack");

/** The `show` text of the rollback record. */
export const goBackText = (r: Obj) => {
  const steps = (r["steps"] ?? []) as ReadonlyArray<{
    readonly code: string;
    readonly message: string;
    readonly params?: Obj;
  }>;
  const turnOff = ((r["actions"] ?? []) as ReadonlyArray<Obj>).some(
    (a) => a["code"] === "turn_off_start_at_login",
  );
  const t = wordsFor();
  return [
    say("goBack.intro"),
    ...steps.flatMap((s, i) => {
      const command = s.params?.["command"];
      const link = s.params?.["link"];
      return [
        `  ${i + 1}. ${text(t, "rollback", s)}`,
        ...(typeof link === "string" && s.code !== "download" ? [`       ${link}`] : []),
        ...(typeof command === "string" ? [`       ${command}`] : []),
        ...(s.code === "turn_off_start_at_login" && turnOff
          ? ["       arroxy rollback turn-off-start-at-login"]
          : []),
        ...(s.code === "remove_command" ? [`       ${say("goBack.removeCommand")}`] : []),
      ];
    }),
  ].join("\n");
};
