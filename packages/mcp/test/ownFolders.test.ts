// What is the person's to say while every file stays: taking a folder of their
// own out of the Library, and what goes for good of the texts Arroxy made.
// Over a core with every area on.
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
        if ((payload as { readonly dryRun?: true }).dryRun !== true) removals.push(payload);
        return { results: [{ ref, outcome: "removed", forgets: { texts: 2, chats: 1 } }] };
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

  it("asks them in a form that names it and says their files stay and which texts and chats go for good, whatever yes the agent wrote, and takes it out only on theirs", async () => {
    const { sends, removals } = folders();
    const args = { call: remove, foldersOk: ["d_1"] };
    const ask = await sends("delete", args, { forms: true });
    if (!(ask instanceof Ask)) throw new Error(`no form: ${JSON.stringify(ask)}`);
    expect(ask.form.message).toContain("Your files stay where they are");
    expect(ask.form.message).toContain("“/Users/me/Movies”");
    expect(ask.form.message).toContain("Deleted for good: 2 transcripts Arroxy made and 1 chat.");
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
          folders: [
            {
              id: "d_1",
              files: 3,
              path: { untrusted: "/Users/me/Movies" },
              forgets: { texts: 2, chats: 1 },
            },
          ],
        },
      },
    });
    expect(await sends("write", { call: remove })).toMatchObject({ isError: true });
    expect(removals).toEqual([]);
    await sends("delete", { call: remove, foldersOk: ["d_1"] });
    expect(removals).toEqual([{ batch: [{ ref }] }]);
  });
});

describe("removing what Arroxy made of files that stay", () => {
  const video = { _tag: "result", id: "r1" };
  const folder = { _tag: "own_folder", id: "d_1" };
  const opened = { _tag: "found_file", id: "f1" };
  // Hand-written, modeled on the core's reports (calls.ts, `RefReport`).
  const made = { outcome: "changed" };
  const gone = { outcome: "removed", forgets: { texts: 1, chats: 0 } };
  const text = { removeText: { source: "translated", language: "de" } };
  it.each([
    ["a transcript", "edit", [{ ref: video, patch: text }], made],
    ["files not found", "edit", [{ ref: folder, patch: { forgetNotFound: true } }], gone],
    ["an opened file", "remove", [{ ref: opened }], gone],
  ])(
    "asks them in a form about %s, and sends it only on their yes",
    async (_, method, batch, did) => {
      const sent: Array<unknown> = [];
      const core: Core = {
        call: async (name, payload) => {
          if (name === "find") return { projected: [] };
          if ((payload as { readonly dryRun?: true }).dryRun !== true) sent.push([name, payload]);
          return { results: [{ ref: batch[0]!.ref, ...did }] };
        },
        calledBy: () => {},
        close: async () => {},
      };
      const tool = tools.find((t) => t.name === "delete")!;
      const args = { [method]: { batch } };
      const { result: ask } = await call(tool, args, core, { forms: true });
      if (!(ask instanceof Ask)) throw new Error(`no form: ${JSON.stringify(ask)}`);
      expect(ask.form.message).toMatch(/for good/);
      const answer = (response: Response) =>
        call(tool, args, core, { forms: true, round: { state: ask.state, response } });
      await answer({ action: "accept", content: { forget: "keep" } });
      await answer({ action: "cancel" });
      expect(sent).toEqual([]);
      await answer({ action: "accept", content: { forget: "delete" } });
      expect(sent).toEqual([[method, { batch }]]);
    },
  );
});
