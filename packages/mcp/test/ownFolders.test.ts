// Taking a folder of the person's own out of the Library, over a core with
// every area on.
import { describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core.ts";
import { Ask, call, type Host, tools } from "../src/tools.ts";
import type { Response } from "../src/wait.ts";

vi.mock("@arroxy/contract/areas", async (original) => ({
  ...(await original<object>()),
  offInRelease: [],
}));

describe("taking a folder of the person's own out of the Library", () => {
  // Hand-written, modeled on the folder's record and its removal (records.ts, `OwnFolderRecord`).
  const ref = { _tag: "own_folder", id: "d_1" };
  const remove = { _tag: "remove", batch: [{ ref }] };
  // A core with that folder, and the removals it was sent.
  const folders = () => {
    const removals: Array<unknown> = [];
    const core: Core = {
      call: async (method, payload) => {
        if (method === "find")
          return { records: [{ _tag: "own_folder", ref, path: "/Users/me/Movies", files: 3 }] };
        removals.push(payload);
        return { results: [{ ref, outcome: "removed" }] };
      },
      calledBy: () => {},
      close: async () => {},
    };
    const sends = async (name: string, args: { readonly [k: string]: unknown }, host: Host = {}) =>
      (
        await call(
          tools.find((t) => t.name === name)!,
          args,
          core,
          host,
        )
      ).result;
    return { sends, removals };
  };

  it("asks them in a form that names it and says their files stay, whatever yes the agent wrote, and takes it out only on theirs", async () => {
    const { sends, removals } = folders();
    const args = { call: remove, foldersOk: ["d_1"] };
    const ask = await sends("delete", args, { forms: true });
    if (!(ask instanceof Ask)) throw new Error(`no form: ${JSON.stringify(ask)}`);
    expect(ask.form.message).toContain("Your files stay where they are");
    expect(ask.form.message).toContain("“/Users/me/Movies”");
    const answer = (response: Response) =>
      sends("delete", args, { forms: true, round: { state: ask.state, response } });
    await answer({ action: "accept", content: { folders: "keep" } });
    await answer({ action: "decline" });
    await answer({ action: "cancel" });
    expect(removals).toEqual([]);
    await answer({ action: "accept", content: { folders: "take_out" } });
    expect(removals).toEqual([{ batch: [{ ref }] }]);
  });

  it("tells the agent to ask them where the host shows no form, and takes nothing out until it brings their yes", async () => {
    const { sends, removals } = folders();
    expect(await sends("delete", { call: remove })).toMatchObject({
      structuredContent: {
        askPerson: {
          folders: [{ id: "d_1", files: 3, path: { untrusted: "/Users/me/Movies" } }],
        },
      },
    });
    expect(await sends("write", { call: remove })).toMatchObject({ isError: true });
    expect(removals).toEqual([]);
    await sends("delete", { call: remove, foldersOk: ["d_1"] });
    expect(removals).toEqual([{ batch: [{ ref }] }]);
  });
});
