import { expect, it } from "vitest";
import { actionFor, allows } from "../src/session-limits.ts";

const bot = { client: "telegram", device: "d_bot" };
const link = { _tag: "link", url: "https://a.example/v" };
const edit = (ref: object, patch: object) => ["edit", { batch: [{ ref, patch }] }] as const;
const task = { _tag: "task", id: "t_1" };

it("the Telegram bot's session adds links, acts on downloads and sets the bot, and can do nothing else", () => {
  const may = [
    ["add", { key: "k", inputs: [link], profile: "music" }],
    ["plan", { of: { _tag: "links", inputs: [link] } }],
    ["get", { ref: { _tag: "queue" } }],
    ["watch", { of: task }],
    ["find", { of: { _tag: "schema" }, fields: ["sites", "tools"] }],
    edit(task, { want: "cancelled" }),
    edit(task, { pick: {}, choices: { folder: "accepted", "*": "accepted" } }),
    ["get", { ref: { _tag: "setting", key: "music_profile" } }],
    edit({ _tag: "queue" }, { want: "paused" }),
    edit({ _tag: "device", id: "d_bot" }, { activeProfile: "music" }),
    edit({ _tag: "site", site: "youtube" }, { profile: "music" }),
    edit({ _tag: "telegram_bot" }, { asksFirst: "always" }),
  ] as const;
  const mayNot = [
    // A person's files and what makes them anew.
    ["remove", { batch: [{ ref: { _tag: "result", id: "r_1" } }] }],
    ["remove", { batch: [{ ref: task }] }],
    edit(task, { rework: ["mp4"] }),
    edit(task, { open: "file" }),
    edit({ _tag: "result", id: "r_1" }, { removeText: {} }),
    // Where things go on the computer, and what lies there.
    ["add", { key: "k", inputs: [link], choices: { folder: "/Users/me/.ssh" } }],
    edit(task, { choices: { folder: "/Users/me/.ssh" } }),
    edit(task, { choices: { "names.item": "x/{title}" } }),
    ["add", { key: "k", inputs: [link, { _tag: "file", path: "/etc/passwd" }] }],
    ["plan", { of: { _tag: "links", inputs: [{ _tag: "file", path: "/etc/passwd" }] } }],
    ["find", { of: { _tag: "schema" }, fields: ["sites", "home"] }],
    ["find", { of: { _tag: "schema" } }],
    // Sign-ins, Arroxy's own settings, and who the bot answers.
    edit({ _tag: "signin", site: "youtube" }, { mode: "browser" }),
    ["get", { ref: { _tag: "signin", site: "youtube" } }],
    ["find", { of: { _tag: "setting" } }],
    ["get", { ref: { _tag: "diagnostics" } }],
    edit({ _tag: "setting", key: "route" }, { value: null }),
    edit({ _tag: "telegram_bot" }, { key: "1:a" }),
    edit({ _tag: "telegram_bot" }, { asksFirst: "always", newCode: true }),
    edit({ _tag: "webhook" }, { address: "https://a.example" }),
    edit({ _tag: "device", id: "d_computer" }, { activeProfile: "music" }),
    edit({ _tag: "device", id: "d_bot" }, { name: "x" }),
    // One part that is none of its refuses the rest.
    [
      "edit",
      {
        batch: [
          { ref: task, patch: { want: "paused" } },
          { ref: { _tag: "queue" }, patch: { sleep: true } },
        ],
      },
    ],
  ] as const;
  expect(may.filter(([m, p]) => !allows(bot, m, p))).toEqual([]);
  expect(mayNot.filter(([m, p]) => allows(bot, m, p))).toEqual([]);
  expect(mayNot.filter(([m, p]) => !allows({ ...bot, client: "renderer" }, m, p))).toEqual([]);
});

it("an action comes to the bot with its call only where that, filled in, would be let through, and else by its name", () => {
  const named = { code: "x", params: { site: "s" } };
  const offered = (patch: object, at?: string) => {
    const action = {
      ...named,
      call: { _tag: "edit", batch: [{ ref: task, patch }] },
      ...(at === undefined ? {} : { slots: [{ at: ["batch", 0, "patch", at], need: "x" }] }),
    };
    return actionFor(bot, action) === action;
  };
  expect(actionFor(bot, { ...named, call: { _tag: "remove" }, slots: [] })).toEqual(named);
  expect([offered({ retry: true }), offered({}, "newLink")]).toEqual([true, true]);
  expect([offered({ rework: [] }), offered({}, "open")]).toEqual([false, false]);
});
