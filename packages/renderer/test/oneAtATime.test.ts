import { expect, test } from "vitest";
import { oneAtATime } from "../src/view/oneAtATime.ts";

test("of 600 questions, one for each link of a paste that arrives, one is on its way at a time, and after it only the last asked; one that fails, at once or later, holds up none", async () => {
  const ask = oneAtATime();
  const asked: Array<number> = [];
  let open = 0;
  let most = 0;
  let settle: (well: boolean) => void = () => {};
  const question = (n: number) => () => {
    asked.push(n);
    most = Math.max(most, ++open);
    return new Promise<void>((done, fail) => {
      settle = (well) => {
        open--;
        if (well) done();
        else fail(new Error("closed"));
      };
    });
  };
  ask(() => {
    throw new Error("no session");
  });
  for (let n = 1; n <= 600; n++) ask(question(n));
  expect(asked).toEqual([1]);
  settle(false);
  await expect.poll(() => asked).toEqual([1, 600]);
  settle(true);
  await expect.poll(() => (ask(question(601)), asked.at(-1))).toBe(601);
  expect(most).toBe(1);
});
