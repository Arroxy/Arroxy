// Which questions may stop asking before a Remove: one that would delete a
// failed download's unfinished files always asks.
import { describe, expect, it } from "vitest";
import type { Action, Task } from "../src/store.ts";
import { mayStop } from "../src/view/asking.ts";

const task = (id: string, state: string, code = "remove"): Task =>
  ({
    ref: { _tag: "task", id },
    state: { _tag: state },
    actions: [{ code }],
  }) as unknown as Task;
const remove = (count: number) =>
  ({ code: "remove", confirm: true, reach: { count } }) as unknown as Action;
const [one, two] = [task("1", "done"), task("2", "cancelled")];

describe("a Remove's questions that may stop asking", () => {
  it("are the key's, the one for several, or both", () => {
    expect(mayStop(remove(1), [one], true)).toEqual(["removeKey"]);
    expect(mayStop(remove(2), [one, two], false)).toEqual(["removeSeveral"]);
    expect(mayStop(remove(2), [one, two], true)).toEqual(["removeKey", "removeSeveral"]);
  });

  it("are none where a download it reaches failed, or isn't known, or the act isn't a Remove", () => {
    const failed = task("3", "failed");
    expect(mayStop(remove(1), [failed], true)).toEqual([]);
    expect(mayStop(remove(3), [one, two, failed], true)).toEqual([]);
    expect(mayStop(remove(3), [one, two], false)).toEqual([]);
    // A playlist closed, whose two finished videos aren't shown, beside one that is.
    const list = { ...task("5", "done"), downloads: {} } as Task;
    expect(mayStop(remove(3), [one, two, list], false)).toEqual([]);
    // One picked that offers no Remove doesn't stand for one that isn't known.
    expect(mayStop(remove(2), [one, task("4", "active", "cancel")], false)).toEqual([]);
    expect(mayStop({ ...remove(2), code: "cancel" }, [one, two], true)).toEqual([]);
  });
});
